/**
 * Orchestrates the three paths. Long jobs are broken into small parallel calls,
 * so the preview fills in live and nothing waits on one giant request.
 */
import type { EditStep } from '../../server/v6';
import type { AcademicSection, Source } from '../../shared/model';
import { ref } from '../../shared/model';
import { projectReferences, researchReview } from './researchReview';
import { api } from '../store';
import { assignIllustrations, publicQuery, matchesTitle } from './illustrations';
import { fillImages } from './slides';
import { visualPlan } from './visualPlan';
import { embedCuratedImage } from './curatedVisuals';
import { DEFAULT_STYLE, effectiveTheme, FONT_PAIRS, normalize, PALETTES, renderTemplate } from './templates';
import { DEFAULT_DOC_STYLE, DEFAULT_FORMAT, displaySections, formatVisibleSectionRef, sectionExcerpt } from './docDesign';
import { filesFor } from './exportFile';
import type { DeckTheme, Figure, Msg, SlideState, V6Project } from './types';

export type Ctx = {
  get: () => V6Project;
  update: (fn: (p: V6Project) => void) => void;
  say: (content: string, tone?: Msg['tone'], files?: string[]) => void;
  progress: (text: string) => void;
  signal: AbortSignal;
  staging?: boolean;
};

const post = (path: string, body: any, signal?: AbortSignal) => api('v6/' + path, body, signal);

export async function pool<T>(items: T[], n: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  const errors: unknown[] = [];
  let cancelled: unknown;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (!cancelled && next < items.length) {
      const i = next++;
      try {
        await fn(items[i], i);
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') cancelled = e;
        else errors.push(e);
      }
    }
  }));
  if (cancelled) throw cancelled;
  return errors;
}

const HARD_STOP = ['PAID_DISABLED', 'QUOTA_UNAVAILABLE', 'QUOTA_REACHED', 'NO_SOURCES', 'VISION_UNAVAILABLE', 'AUTH_REQUIRED'];

/** Retries a step the student should never have to retry by hand: three tries, widening gaps. */
async function retry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      const e = error as Error & { status?: number; code?: string };
      const transient = e instanceof TypeError
        || [429, 500, 502, 503, 504].includes(e.status ?? 0)
        || ['CAPACITY_LIMIT', 'PROVIDER_UNAVAILABLE', 'MODEL_UNAVAILABLE', 'NO_COMPATIBLE_PROVIDER', 'INVALID_OUTPUT', 'OUTPUT_LIMIT', 'MODEL_OVER_BUDGET'].includes(e.code ?? '');
      if (e.name === 'AbortError' || !transient || HARD_STOP.includes(e.code ?? '') || attempt === attempts - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt + Math.round(Math.random() * 400)));
    }
  }
  throw last;
}

const ar = (p: V6Project) => (p.ro?.language || p.dk?.language) === 'Arabic';
export const wordsIn = (s: AcademicSection | null) => s ? s.paragraphs.reduce((n, x) => n + x.text.split(/\s+/).filter(Boolean).length, 0) : 0;

/* ───────────────────────── Research & Lab ───────────────────────── */

/** Gives every section its own slice of the evidence so citations spread across many real references. */
export function distribute(sources: Source[], sections: number, per = 8) {
  if (!sources.length) return Array.from({ length: sections }, () => [] as Source[]);
  return Array.from({ length: sections }, (_, i) => {
    const pick: Source[] = [];
    for (let k = 0; k < Math.min(per, sources.length); k++) pick.push(sources[(i * Math.ceil(per / 2) + k) % sources.length]);
    return [...new Map(pick.map(s => [s.id, s])).values()];
  });
}

const slim = (s: Source) => ({ id: s.id, title: s.title, year: s.year, abstract: s.abstract.slice(0, 1400) });

async function writeSection(ctx: Ctx, i: number, given: Source[], instruction?: string, edit?: { editRequest: string; editMaterials: { name: string; text: string }[] }) {
  const p = ctx.get();
  const previous = p.sections?.[i] as (AcademicSection & { keyPoint?: string }) | null | undefined;
  if (instruction && previous) {
    const cited = new Set([...previous.paragraphs, ...previous.tables].flatMap(item => item.sourceIds));
    const keep = p.sources.filter(source => cited.has(source.id));
    given = [...keep, ...given.filter(source => !cited.has(source.id))].slice(0, 40);
  }
  const res = await retry(() => post('research/section', {
    options: p.ro, title: p.title, outline: p.outline!.map(o => o.heading), section: p.outline![i], index: i,
    ...edit,
    sourceIds: given.map(s => s.id), sources: given.map(slim),
    ...(instruction ? {
      instruction: instruction.slice(0, 4000),
      previous: previous ? {
        id: previous.id, heading: previous.heading, paragraphs: previous.paragraphs,
        tables: previous.tables, diagram: previous.diagram, keyPoint: previous.keyPoint,
      } : null,
    } : {}),
  }, ctx.signal));
  ctx.signal.throwIfAborted();
  if (!res.section?.paragraphs?.some((item: { text: string }) => item.text.trim()))
    throw new Error('القسم رجع فاضي. جرّب تاني.');
  if (previous && instruction && JSON.stringify([previous.heading, previous.paragraphs, previous.tables, previous.diagram]) ===
      JSON.stringify([res.section.heading, res.section.paragraphs, res.section.tables, res.section.diagram]))
    throw new Error('الرد رجّع نفس المحتوى. حدّد التغيير المطلوب.');
  if (!previous && p.sections?.some(section => section?.id === res.section.id))
    res.section.id = crypto.randomUUID();
  ctx.update(q => {
    const old = q.sections![i] as (AcademicSection & { figure?: Figure }) | null;
    const figure = old?.figure ?? (instruction ? undefined : q.studentFigures?.[i]);
    q.sections![i] = figure ? { ...res.section, figure } : res.section;
    if (old) delete q.citationReview?.[old.id];
    if (instruction) q.outline![i].heading = res.section.heading.slice(0, 200);
    if (res.droppedCitations) (q.citationReview ??= {})[res.section.id] = res.droppedCitations;
  });
}

export async function runResearch(ctx: Ctx) {
  const existing = ctx.get();
  if (existing.outline?.length && existing.sections) return completeResearch(ctx);
  const o = existing.ro!;
  ctx.progress('بخطط هيكل البحث…');
  const plan = await post('research/plan', o, ctx.signal);
  ctx.update(p => { p.title = o.topic.trim(); p.outline = plan.sections; p.queries = plan.queries; p.sections = plan.sections.map(() => null); p.citationReview = {}; p.sources = []; });
  ctx.say(`خطة البحث جاهزة: **${plan.sections.length} أجزاء** بحوالي **${plan.totalWords} كلمة** عشان يطلع ${o.pages} صفحة.`, 'progress');

  await completeResearch(ctx);
}

async function completeResearch(ctx: Ctx) {
  const p = ctx.get();
  const o = p.ro!;
  const outline = p.outline!;
  let sources = p.sources;
  if (o.sourceMode !== 'none' && !sources.length) {
    ctx.progress(o.sourceMode === 'scientific' ? 'بدوّر في PubMed و Europe PMC على مراجع حقيقية…' : 'بدوّر في قواعد البيانات الأكاديمية على مراجع حقيقية…');
    const want = Math.min(40, Math.max(o.minRefs + 6, 12));
    const r = await retry(() => post('sources', { queries: (p.queries?.length ? p.queries : [o.topic.slice(0, 200)]).slice(0, 5), mode: o.sourceMode, recentYears: o.recentYears, want }, ctx.signal));
    sources = r.sources;
    ctx.update(p => { p.sources = sources; });
    const short = sources.length < o.minRefs;
    ctx.say(`لقيت **${sources.length} مرجع حقيقي** من ${r.via}، كلهم ليهم ملخص منشور واتأكدت إنهم موجودين فعلًا.${short ? ` ده أقل من الـ ${o.minRefs} اللي طلبتهم، فهكمّل بالموجود ومش هألّف أي مرجع.` : ''}`, short ? 'error' : 'progress');
  }

  const per = distribute(sources, outline.length, Math.max(6, Math.ceil((o.minRefs * 2) / outline.length) + 3));
  const missing = p.sections!.flatMap((section, i) => section ? [] : [i]);
  let done = outline.length - missing.length;
  ctx.progress(`بكتب الأجزاء مع بعض… ${done}/${outline.length}`);
  // Three at a time keeps the provider happy; each section already retries itself.
  const errors = await pool(missing, 3, async i => {
    await writeSection(ctx, i, per[i]);
    ctx.progress(`بكتب الأجزاء مع بعض… ${++done}/${outline.length}`);
  });
  // Anything still missing gets a second, slower pass so the student is not asked to press «كمّل».
  let failed = errors.length;
  if (failed && !ctx.signal.aborted) {
    const still = ctx.get().sections!.flatMap((section, i) => section ? [] : [i]);
    if (still.length) {
      ctx.progress(`بصلّح ${still.length} أجزاء ما اكتملتش…`);
      await new Promise(resolve => setTimeout(resolve, 2200));
      const second = await pool(still, 2, async i => {
        await writeSection(ctx, i, per[i]);
        ctx.progress(`بصلّح الأجزاء الناقصة… ${++done}/${outline.length}`);
      });
      failed = second.length;
    } else failed = 0;
  }
  finishResearch(ctx, failed);
}

function finishResearch(ctx: Ctx, failed: number) {
  const p = ctx.get();
  const written = p.sections!.filter(Boolean) as AcademicSection[];
  const words = written.reduce((n, s) => n + wordsIn(s), 0);
  const cited = projectReferences(p);
  const review = researchReview(p);
  const missing = p.sections!.length - written.length;
  ctx.update(q => { q.status = failed ? 'error' : 'ready'; q.progress = ''; q.lastError = failed ? `فيه ${missing} أجزاء ما اكتملتش` : ''; });
  if (failed) ctx.say(`اتكتب ${written.length} من ${p.sections!.length} أجزاء. الأجزاء المكتوبة محفوظة. اكتب «كمّل» عشان تعيد محاولة الأجزاء الناقصة.`, 'error', ['resume']);
  else ctx.say(`${review.length ? 'مسودة البحث جاهزة للمراجعة' : 'البحث جاهز ✅'}\n- **${words.toLocaleString('en')} كلمة** في ${written.length} أجزاء\n- **${cited.length} مرجع** مستخدم فعلًا جوه الكلام${p.ro!.sourceMode !== 'none' ? ` (${p.ro!.citationStyle})` : ''}${review.length ? '\n\n' + review.join('\n') : ''}\n\nتقدر تنزّله PDF أو Word، أو قولّي أعدّل إيه. مثال: "الجزء التالت ناشف زوّد أمثلة" أو "ضيف جزء عن العلاج الطبيعي".`, 'success', ['classic_pdf', 'word', 'premium_pdf']);
}

export async function resumeResearch(ctx: Ctx) {
  const p = ctx.get();
  if (!p.outline?.length || !p.sections) return runResearch(ctx);
  await completeResearch(ctx);
}

export function referenceList(p: V6Project) {
  return projectReferences(p).map(s => ref(s, p.ro?.citationStyle || 'APA'));
}

/* ───────────────────────── Presentation ───────────────────────── */

const STYLE_PALETTE: Record<string, string> = { clinical: 'clinical', modern: 'deep-blue', academic: 'ivory', bold: 'bold' };

export function baseTheme(p: V6Project): DeckTheme {
  const pal = PALETTES.find(x => x.id === STYLE_PALETTE[p.dk?.style || 'clinical'])!.theme;
  const arabic = p.dk?.language === 'Arabic';
  const fonts = arabic ? { headingFont: 'Cairo', bodyFont: 'Cairo' } : p.dk?.style === 'academic' ? { headingFont: 'Playfair Display', bodyFont: 'Lato' } : { headingFont: 'Montserrat', bodyFont: 'Inter' };
  return { ...pal, ...fonts };
}
export const themeOf = (p: V6Project) => effectiveTheme(p.theme || baseTheme(p), p.style || DEFAULT_STYLE);
const refsText = (p: V6Project) => p.sources.slice(0, 20).map(s => `${s.id} = ${(s.authors[0] || '').split(' ')[0]} ${s.year || ''}`).join('\n');

/** Draws a template slide (free, instant) and inserts real images. */
async function drawSlide(p: V6Project, i: number) {
  const s = p.slides![i];
  if (!s.data || s.custom) return s.html;
  const need = visualPlan(s.plan);
  const data = { ...s.data };
  data.imageQuery = '';
  const chosen = s.plan.imageIndex === undefined ? undefined : p.dk?.images?.[s.plan.imageIndex];
  if (!data.userImage && !data.hideImage && chosen?.src.startsWith('/')) {
    data.userImage = await embedCuratedImage(chosen.src).catch(() => '');
    if (data.userImage) data.imageCredit = chosen.credit;
  }
  let review: SlideState['visualReview'] = data.userImage ? 'student' : need.required || s.plan.art ? 'needs-image' : 'not-required';
  const asset = s.plan.art;
  if (asset && !chosen && !data.userImage && !data.hideImage && data.items.length >= 2 && (data.items.length <= 4 || (data.items.length===5 && data.items.every(x=>x.text.length<=72 && x.title.length<=28))) &&
      ['cards','checklist','steps','image_points','image_full','agenda'].includes(data.layout)) {
    const src = asset.src.startsWith('/medical-visuals/') ? await embedCuratedImage(asset.src).catch(()=>'') : asset.src;
    if (/^data:image\/(png|jpeg|webp);base64,/.test(src)) {
      data.userImage=src; data.imageCredit=asset.credit;
      data.layout='image_points'; review='verified';
    }
  }
  if (!data.userImage && ['image_points', 'image_full'].includes(data.layout)) {
    data.layout = data.items.length >= 2 ? 'cards' : 'section';
  }
  s.visualReview = review;
  return fillImages(renderTemplate(data, i + 1, p.slides!.length, p.style || DEFAULT_STYLE, p.dk?.language === 'Arabic', p.coverInfo || { presenter: '', institution: '', date: '' }, p.title), false);
}

/** Re-renders every template slide after a style, cover, order or text change. No AI call. */
export async function redraw(ctx: Ctx, only?: number[]) {
  const p = ctx.get();
  if (!p.slides) return;
  const idx = only || p.slides!.map((_, i) => i);
  const htmls = await Promise.all(idx.map(i => drawSlide(p, i)));
  ctx.update(q => idx.forEach((i, k) => { if (q.slides![i] && !q.slides![i].custom && q.slides![i].data) q.slides![i].html = htmls[k]; }));
}

async function fillBatch(ctx: Ctx, idx: number[], instruction?: string, freeOnly = false) {
  const p = ctx.get();
  const dk = p.dk!;
  ctx.update(q => idx.forEach(i => { q.slides![i].status = 'working'; }));
  try {
    const fill = () => post('deck/fill', {
      language: dk.language, audience: dk.audience, notes: dk.notes, imagery: dk.imagery, deckTitle: p.title,
      slides: idx.map(i => {
        const { title, layout, content, keyMessage } = p.slides![i].plan;
        return dk.hybrid && !instruction ? { number: i + 1, title, layout, content: content || keyMessage } : { number: i + 1, ...p.slides![i].plan };
      }),
      hybrid: dk.hybrid && !instruction ? true : undefined,
      freeOnly: freeOnly || undefined,
      ...(instruction ? { instruction, current: idx.map(i => ({ ...p.slides![i].data, notes: p.slides![i].notes })) } : {}),
      referencesText: refsText(p),
    }, ctx.signal);
    const res = await retry(fill);
    const current = ctx.get();
    const slides = idx.map((i, k): SlideState => {
      const { notes, ...content } = res.slides[k];
      const previous = current.slides![i];
      const data = normalize(content);
      if (previous.plan.lockedTitle) data.title = previous.plan.title;
      const chosen = previous.plan.imageIndex === undefined ? undefined : dk.images?.[previous.plan.imageIndex];
      if (chosen && !previous.data) {
        data.userImage = chosen.src.startsWith('/') ? '' : chosen.src;
        data.imageCredit = chosen.credit;
        data.layout = data.items.length >= 2 ? 'image_points' : 'image_full';
      }
      if (previous.data?.hideImage) data.hideImage = true;
      if (previous.data?.userImage) {
        data.userImage = previous.data.userImage;
        data.imageCredit = previous.data.imageCredit;
        data.layout = previous.data.layout;
      }
      return { ...previous, plan: { ...previous.plan, layout: data.layout }, data, custom: false, notes: notes || previous.notes, status: 'done', error: undefined };
    });
    const next = { ...current, slides: [...current.slides!] };
    idx.forEach((i, k) => { next.slides[i] = slides[k]; });
    const html = await Promise.all(idx.map(i => drawSlide(next, i)));
    ctx.signal.throwIfAborted();
    ctx.update(q => idx.forEach((i, k) => { q.slides![i] = { ...slides[k], html: html[k] }; }));
  } catch (e) {
    ctx.update(q => idx.forEach(i => { q.slides![i].status = q.slides![i].html ? 'done' : 'error'; q.slides![i].error = (e as Error).message; }));
    throw e;
  }
}

/** Premium only: a bespoke slide drawn by the designer model (Claude Sonnet). */
async function designBatch(ctx: Ctx, idx: number[], instruction?: string) {
  const p = ctx.get();
  const dk = p.dk!;
  ctx.update(q => idx.forEach(i => { q.slides![i].status = 'working'; }));
  try {
    const res = await retry(() => post('deck/design', {
      options: { topic: dk.topic, slides: dk.slides, language: dk.language, style: dk.style, imagery: dk.imagery, notes: dk.notes, audience: dk.audience },
      title: p.title, theme: themeOf(p), total: p.slides!.length, start: idx[0],
      slides: idx.map(i => ({ ...p.slides![i].plan, kind: p.slides![i].plan.layout, visual: 'a bespoke diagram that explains the key message', imageQuery: null })),
      ...(instruction ? { instruction, current: idx.map(i => p.slides![i].html) } : {}),
      referencesText: refsText(p),
    }, ctx.signal));
    const filled = await Promise.all(res.slides.map((s: any) => fillImages(s.html, false)));
    ctx.signal.throwIfAborted();
    ctx.update(q => idx.forEach((i, k) => { q.slides![i] = { ...q.slides![i], html: filled[k], notes: res.slides[k].notes, custom: true, status: 'done', error: undefined }; }));
  } catch (e) {
    ctx.update(q => idx.forEach(i => { q.slides![i].status = q.slides![i].html ? 'done' : 'error'; q.slides![i].error = (e as Error).message; }));
    throw e;
  }
}

function chunks(list: number[], size: number) {
  const out: number[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function produce(ctx: Ctx, idx: number[], label: string, freeOnly = false) {
  const p = ctx.get();
  const custom = idx.filter(i => !p.slides![i].data && p.slides![i].plan.custom && p.dk!.premium && !p.dk!.hybrid && !visualPlan(p.slides![i].plan).required);
  const normal = idx.filter(i => !custom.includes(i));
  const jobs: (() => Promise<void>)[] = [
    ...chunks(normal, 5).map(b => () => fillBatch(ctx, b, undefined, freeOnly)),
    ...custom.map(i => () => designBatch(ctx, [i]).catch(() => { ctx.signal.throwIfAborted(); return fillBatch(ctx, [i]); })),
  ];
  let done = 0;
  ctx.progress(`${label} 0/${idx.length}`);
  return pool(jobs, 4, async job => { await job(); done = ctx.get().slides!.filter((s, i) => idx.includes(i) && s.status === 'done').length; ctx.progress(`${label} ${done}/${idx.length}`); });
}

async function onlineArt(slides:SlideState['plan'][], signal:AbortSignal){
  const jobs=slides.map((s,i)=>({s,i,q:publicQuery(s.title)}))
    .filter(({s,q})=>q&&!s.art&&s.imageIndex===undefined&&!s.custom&&['cards','steps','image_points','checklist'].includes(s.layout))
    .sort((a,b)=>Number(visualPlan(b.s).required)-Number(visualPlan(a.s).required)).slice(0,8);
  const found:{i:number;art:{src:string;credit:string}}[]=[];
  const seen=new Set<string>();
  const stop=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
  await pool(jobs,2,async({i,q})=>{
    if(stop.aborted)return;
    const {image}=await api('images',{query:q,exclude:[...seen]},stop);
    if(!image||seen.has(image.title)||!matchesTitle(q,image.title)||image.data.length>900000||
       !/^data:image\/(png|jpeg);base64,/.test(image.data))return;
    seen.add(image.title);
    found.push({i,art:{src:image.data,credit:image.attribution}});
  });
  return found;
}

export async function runDeck(ctx: Ctx, freeOnly = false) {
  const dk = ctx.get().dk!;
  let sources: Source[] = ctx.get().sources;
  if (dk.withSources) {
    ctx.progress('بدوّر على مراجع علمية حقيقية للعرض…');
    try {
      const r = await post('sources', { queries: [dk.topic.slice(0, 180)], mode: 'scientific', recentYears: 10, want: 12 }, ctx.signal);
      sources = r.sources;
      ctx.update(p => { p.sources = sources; });
      ctx.say(`لقيت **${sources.length} مرجع حقيقي** هبني عليهم الأرقام والمعلومات.`, 'progress');
    } catch { ctx.signal.throwIfAborted(); ctx.say('مقدرتش أوصل لقواعد البيانات دلوقتي، فهكمّل العرض من المحتوى اللي عندي من غير أرقام محتاجة مرجع.', 'error'); }
  }
  ctx.progress('بخطط قصة العرض واختار تصميم كل شريحة…');
  const plan = await post('deck/plan', { topic: dk.topic, content: dk.content, slides: dk.slides, language: dk.language, style: dk.style, imagery: dk.imagery, notes: dk.notes, audience: dk.audience, premium: dk.premium && !dk.hybrid, hybrid: dk.hybrid || undefined, freeOnly: freeOnly || undefined, sources: sources.slice(0, 30).map(slim) }, ctx.signal);
  if (dk.hybrid && !freeOnly) {
    try {
      const art = await post('deck/visual-plan', {
        slides: plan.slides.map((slide: SlideState['plan']) => slide.title.slice(0, 85)),
        images: (dk.images || []).map(image => image.title.slice(0, 90)),
      }, ctx.signal);
      for (const { slide, layout } of art.designs) plan.slides[slide - 1].layout = layout;
      for (const { slide, image } of art.images) {
        plan.slides[slide - 1].imageIndex = image;
        plan.slides[slide - 1].layout = 'image_points';
      }
      const used = new Set(art.images.map((item: { image: number }) => item.image));
      const unused = (dk.images || []).filter((_, i) => !used.has(i));
      if (unused.length) ctx.say(`صور محتاجة توزيع يدوي: ${unused.map(image => image.title).join('، ')}`, 'progress');
    } catch {
      ctx.signal.throwIfAborted();
      ctx.say('مراجعة التصميم ما اكتملتش داخل الميزانية. هكمّل بالقوالب الموجودة. الصور المختارة تقدر تضيفها يدويًا.', 'progress');
    }
  }
  const planned: SlideState['plan'][] = plan.slides;
  if (dk.imagery !== 'diagrams' && (!dk.images || dk.images.length)) {
    assignIllustrations(planned, (dk.images || []).map(im=>im.src));
  }
  ctx.update(p => {
    p.title = plan.title; p.subtitle = plan.subtitle;
    p.theme = baseTheme(p); p.style = p.style || { ...DEFAULT_STYLE };
    p.slides = plan.slides.map((s: any) => ({ plan: s, html: '', notes: '', status: 'waiting' } as SlideState));
  });
  const custom = plan.slides.filter((s: any) => s.custom).length;
  ctx.say(`خطة العرض جاهزة: **${plan.slides.length} شريحة**${custom ? `، منهم ${custom} برسومات مخصصة (Premium)` : ''}. ببدأ أكتب وأصمم…`, 'progress');
  const additions = dk.webImages ? onlineArt(planned,ctx.signal) : Promise.resolve([]);
  const errors = await produce(ctx, plan.slides.map((_: unknown, i: number) => i), 'بصمم الشرايح…', freeOnly);
  const extra = await additions;
  ctx.signal.throwIfAborted();
  if(extra.length){
    ctx.update(p=>{for(const {i,art} of extra)p.slides![i].plan.art=art;});
    await redraw(ctx,extra.map(x=>x.i));
  }
  finishDeck(ctx, errors.length);
}

function finishDeck(ctx: Ctx, failed: number) {
  const p = ctx.get();
  const ok = p.slides!.filter(s => s.status === 'done' && s.html).length;
  const missing = p.slides!.length - ok;
  ctx.update(q => { q.status = failed || missing ? 'error' : 'ready'; q.progress = ''; q.lastError = missing ? `فيه ${missing} شرائح ما اكتملتش` : failed ? 'فيه تعديل ما اكتملش' : ''; });
  if (missing) ctx.say(`اتصمم ${ok} من ${p.slides!.length} شريحة. الشرائح اللي خلصت محفوظة. ${p.dk?.hybrid ? 'اكتب «كمّل» للمحاولة عبر المزود المجاني.' : 'اكتب «كمّل» عشان تعيد محاولة الشرائح الناقصة.'}`, 'error', ['resume']);
  else if (failed) ctx.say('النسخة السابقة من الشرائح محفوظة. جرّب التعديل تاني.', 'error');
  else ctx.say(`العرض جاهز ✅ **${ok} شريحة**${p.dk!.notes ? ' مع ملاحظات المتحدث' : ''}.\n\n- **🎨 التنسيق**: غيّر الألوان والخط وحجم العناوين والغلاف فورًا ومجانًا.\n- دوس على أي شريحة وبعدين **✏️ تعديل النص** عشان تعدّل الكلام بإيدك.\n- أو اكتب طلبك هنا: "الشريحة 4 زحمة"، "ضيف شريحة عن الأعراض بعد 5".`, 'success', ['pptx', 'deck_pdf']);
}

export async function resumeDeck(ctx: Ctx) {
  const p = ctx.get();
  if (!p.slides?.length) return runDeck(ctx, !!p.dk?.hybrid); // stopped before the plan existed
  const recover = p.slides.flatMap((slide, i) => !slide.html && slide.data && !slide.custom ? [i] : []);
  if (recover.length) {
    await redraw(ctx, recover);
    ctx.signal.throwIfAborted();
    ctx.update(q => recover.forEach(i => { if (q.slides![i].html) q.slides![i].status = 'done'; }));
  }
  const missing = ctx.get().slides!.flatMap((slide, i) => slide.status === 'done' && slide.html ? [] : [i]);
  ctx.update(q => { q.status = 'working'; });
  const errors = await produce(ctx, missing, 'بكمّل الشرايح…', !!p.dk?.hybrid);
  finishDeck(ctx, errors.length);
}

/** Direct, free edits from the style panel or text editor (no AI). */
export async function applyStyle(ctx: Ctx, fn: (p: V6Project) => void, label = 'تنسيق') {
  snapshot(ctx, label);
  ctx.update(fn);
  await redraw(ctx);
}

/* ───────────────────────── Chat edits ───────────────────────── */

export function snapshot(ctx: Ctx, label: string) {
  if (ctx.staging) return;
  ctx.update(p => {
    p.history = [...(p.history || []).slice(-14), { label, sections: p.sections ? structuredClone(p.sections) : undefined, slides: p.slides ? structuredClone(p.slides) : undefined, style: p.style ? { ...p.style } : undefined, coverInfo: p.coverInfo ? { ...p.coverInfo } : undefined, extra: structuredClone({ outline: p.outline, sources: p.sources, citationReview: p.citationReview, studentFigures: p.studentFigures, docFormat: p.docFormat, docStyle: p.docStyle, cover: p.cover, coverStyle: p.coverStyle, coverImage: p.coverImage, logo: p.logo, title: p.title, ro: p.ro }) }];
  });
}

export function undo(ctx: Ctx) {
  const p = ctx.get();
  const last = p.history?.at(-1);
  if (!last) return ctx.say('مفيش تعديل قبل كده أرجّعه.');
  ctx.update(q => { if (last.sections) q.sections = last.sections; if (last.slides) q.slides = last.slides; if (last.style) q.style = last.style; if (last.coverInfo) q.coverInfo = last.coverInfo; if (last.extra) Object.assign(q, last.extra); q.history = q.history!.slice(0, -1); });
  if (p.kind === 'deck') redraw(ctx);
  ctx.say(`رجّعت النسخة اللي قبل: ${last.label} ↩️`, 'success');
}

/** Free design layer: the AI writes scoped CSS for requests the ready-made options can't express. */
async function applyCss(ctx: Ctx, message: string) {
  const p = ctx.get();
  const deck = p.kind === 'deck';
  const current = deck ? p.style?.customCss || '' : p.docFormat?.css || '';
  const r = await post('style/css', { kind: deck ? 'deck' : 'doc', instruction: message, current }, ctx.signal);
  if (!r.css || r.css === current || !r.changes?.length) return { changes: [] as string[], unsupported: r.unsupported as string };
  await applyStyle(ctx, q => {
    if (deck) q.style = { ...DEFAULT_STYLE, ...(q.style || {}), customCss: r.css };
    else q.docFormat = { ...DEFAULT_FORMAT, ...(q.docFormat || {}), css: r.css };
  }, 'تصميم حر');
  return { changes: r.changes as string[], unsupported: r.unsupported as string };
}

/** Puts the student's own picture on the slide(s) they asked about. */
function placeImage(ctx: Ctx, idx: number[], image: string) {
  ctx.update(q => idx.forEach(i => {
    const s = q.slides![i];
    if (!s?.data || s.custom) return;
    const keep = ['image_points', 'image_full', 'cover'].includes(s.data.layout);
    s.data = { ...s.data, userImage: image, hideImage: false, layout: keep ? s.data.layout : s.data.items.length >= 2 ? 'image_points' : 'image_full' };
    s.plan.layout = s.data.layout;
  }));
  void redraw(ctx, idx);
  ctx.say(`حطّيت صورتك في الشريحة ${idx.map(i => i + 1).join('، ')} 🖼️ (تقدر تشيلها من ✏️ تعديل النص)`, 'success');
}

/** Cover / title page edits from chat, applied for real and reported honestly. */
async function editCover(ctx: Ctx, message: string, instruction: string) {
  const p = ctx.get();
  const deck = p.kind === 'deck';
  ctx.progress('بعدّل الغلاف…');
  const ci = p.coverInfo || { presenter: '', institution: '', date: '' };
  const c0 = p.slides?.[0]?.data;
  const current = deck
    ? { title: c0?.title || p.title, subtitle: c0?.subtitle || '', student: ci.presenter, university: ci.institution, date: ci.date, nameSize: p.style?.coverNameScale || 1, titleSize: p.style?.coverTitleScale || 1 }
    : { title: p.title, ...p.cover, nameSize: p.coverStyle?.nameScale || 1, titleSize: p.coverStyle?.titleScale || 1 };
  const r = await post('cover/edit', { kind: p.kind, instruction: instruction || message, current }, ctx.signal);
  const NS: Record<string, number> = { normal: 1, large: 1.3, xlarge: 1.6 };
  const TS: Record<string, number> = { smaller: 0.85, normal: 1, large: 1.15, xlarge: 1.3 };
  const changes: string[] = [];
  const label: Record<string, string> = { title: 'العنوان', subtitle: 'العنوان الفرعي', student: deck ? 'اسم المقدّم' : 'اسم الطالب', university: deck ? 'الجامعة' : 'الجامعة', faculty: 'الكلية', course: 'المادة', professor: 'اسم الدكتور', date: 'التاريخ' };
  for (const k of Object.keys(label)) if (r[k] && r[k] !== (current as any)[k]) changes.push(`${label[k]}: ${r[k]}`);
  if (r.nameSize) changes.push(`حجم الأسماء: ${Math.round(NS[r.nameSize] * 100)}%`);
  if (r.titleSize) changes.push(`حجم العنوان: ${Math.round(TS[r.titleSize] * 100)}%`);
  ctx.progress('');
  if (!changes.length) return ctx.say(`مقدرتش أفهم التعديل المطلوب على الغلاف، فما غيّرتش حاجة.${r.unsupported ? `\n⚠️ مش مدعوم: ${r.unsupported}` : ''}\nاكتب مثلًا: "كبّر الأسماء في الغلاف" أو "غيّر اسم الدكتور لـ ...".`, 'error');
  await applyStyle(ctx, q => {
    if (deck) {
      q.coverInfo = { presenter: r.student || ci.presenter, institution: r.university || ci.institution, date: r.date || ci.date };
      q.style = { ...DEFAULT_STYLE, ...(q.style || {}), ...(r.nameSize ? { coverNameScale: NS[r.nameSize] } : {}), ...(r.titleSize ? { coverTitleScale: TS[r.titleSize] } : {}) };
      const s0 = q.slides?.[0];
      if (s0?.data) s0.data = { ...s0.data, ...(r.title ? { title: r.title } : {}), ...(r.subtitle ? { subtitle: r.subtitle } : {}) };
      if (r.title) q.title = r.title;
    } else {
      q.cover = { ...q.cover, ...Object.fromEntries(['student', 'university', 'faculty', 'course', 'professor', 'date'].filter(k => r[k]).map(k => [k, r[k]])) };
      if (r.title) q.title = r.title;
      q.coverStyle = { nameScale: r.nameSize ? NS[r.nameSize] : q.coverStyle?.nameScale || 1, titleScale: r.titleSize ? TS[r.titleSize] : q.coverStyle?.titleScale || 1 };
    }
  }, 'تعديل الغلاف');
  return ctx.say(`اتعدّل الغلاف فعلًا ✅\n${changes.map(c => '- ' + c).join('\n')}${r.unsupported ? `\n⚠️ مقدرش أعمل: ${r.unsupported}` : ''}\n${deck ? 'الشريحة الأولى اتحدّثت في المعاينة.' : 'الغلاف بيظهر في الملف، حمّله من هنا:'}`, 'success', deck ? undefined : ['classic_pdf', 'word', 'premium_pdf']);
}

export async function handleMessage(ctx: Ctx, message: string, selected: number | null, attachments: { name: string; text: string; image?: string }[] = []) {
  const p = ctx.get();
  const deck = p.kind === 'deck';
  if(deck && /^(اختصر الشرائح الكثيفة|shorten dense slides)$/i.test(message.trim())){
    const dense=(p.slides||[]).flatMap((s,i)=>s.status==='done' && !s.custom && s.data && s.data.items.map(x=>x.text).join(' ').split(/\s+/).length>65?[i]:[]);
    if(!dense.length)return ctx.say('مفيش شرائح عادية محتاجة اختصار.');
    snapshot(ctx,'اختصار الشرائح الكثيفة');
    for(const batch of chunks(dense,4)){
      ctx.progress('باختصر الشرائح '+batch.map(i=>i+1).join('، '));
      await fillBatch(ctx,batch,'Shorten body to under 55 words total. Keep title, layout, language, scientific terms, citations, numbers and key meaning. Move extra detail to notes.');
    }
    return ctx.say('راجعت نص '+dense.length+' شريحة. تقدر تكتب تراجع لاستعادة النسخة السابقة.');
  }
  if(deck && /^(راجع الشرائح|راجع العرض|review slides)$/i.test(message.trim())){
    const issues:string[]=[];
    const seen=new Set<string>();
    for(const [i,s] of (p.slides||[]).entries()){
      const title=(s.data?.title||s.plan.title).trim().toLowerCase();
      const reasons=[];
      if(s.status!=='done')reasons.push('غير مكتملة');
      if(s.visualReview==='needs-image')reasons.push('محتاجة صورة مطابقة');
      if(seen.has(title))reasons.push('عنوان مكرر');
      seen.add(title);
      if(s.data && s.data.items.map(x=>x.text).join(' ').split(/\s+/).length>65)reasons.push('نص كثيف');
      if(reasons.length)issues.push((i+1)+' · '+reasons.join('، '));
    }
    return ctx.say(issues.length?'راجع الشرائح دي\n'+issues.join('\n')+'\nاكتب مثلًا «اختصر الشريحة ٣» أو «غيّر صورة الشريحة ٥».':'الفحص المبدئي خلص. العناوين مختلفة والشرائح مكتملة.');
  }
  if ((deck || !p.outline?.length || p.sections?.some(section => !section)) && /^(كمل|كمّل|continue|resume|كمله|كملها)\s*$/i.test(message.trim())) return deck ? resumeDeck(ctx) : resumeResearch(ctx);
  if (/^(تراجع|ارجع|رجّع|رجع|رجعها|undo)(\s|$|[.!،])/i.test(message.trim())) return undo(ctx);

  const items = deck ? (p.slides || []).map(s => s.plan.title) : (p.outline || []).map(o => o.heading);
  if (!items.length) return ctx.say('الخطة لسه مكملتش. اكتب «كمّل» عشان تبدأ من المرحلة دي.');
  ctx.progress('بفهم طلبك…');
  const past = p.messages.at(-1)?.role === 'user' && p.messages.at(-1)?.content === message ? p.messages.slice(0, -1) : p.messages;
  const approved = !deck && /^(?:ايو[اه]|أيو[اه]|تمام|اوكي|أوكي|نف[ّ]?ذ|كم[ّ]?ل|ماشي|موافق|ok|yes|go ahead|proceed|[ !.،])+$/i.test(message.trim());
  let relevant = past.filter(m => m.tone !== 'progress');
  if (approved) {
    // A short confirmation only accepts the most recent proposal. Retrying
    // after an error must not replay older, already committed changes.
    const proposal = relevant.map(m => m.role === 'assistant' && m.tone !== 'error').lastIndexOf(true);
    if (proposal >= 0) relevant = relevant.slice(Math.max(0, proposal - 1), proposal + 1);
  }
  const history = relevant.slice(deck ? -10 : -24).map(m => ({
    role: m.role, content: approved ? m.content.slice(-1500) : m.content.slice(0, 1400),
  }));
  const total = deck ? p.slides!.length : p.outline!.length;
  const finished = deck ? p.slides!.filter(s => s.status === 'done').length : p.sections!.filter(Boolean).length;
  const state = { status: p.status, progress: p.progress.slice(0, 200), lastError: (p.lastError || '').slice(0, 400), done: finished, total };
  const edit = { editRequest: message, editMaterials: attachments.map(({ name, text }) => ({ name, text })) };
  const image = attachments.find(a => a.image)?.image;
  if (message.length > 4000) throw new Error('الرسالة أطول من ٤٠٠٠ حرف. ارفع النص في ملف مع طلب مختصر.');
  // Only short, unambiguous requests bypass planning. Compound messages always reach the planner.
  if (!deck && /^(?:ابعت(?:لي)? |تحميل |نزّل )?(?:ال)?(?:pdf|word|ورد|بي دي اف)[.!؟ ]*$/i.test(message.trim()) && !attachments.length) {
    ctx.progress('');
    return ctx.say('اضغط للتحميل.', undefined, [/word|ورد/i.test(message) ? 'word' : 'classic_pdf']);
  }
  const excerpts = deck ? undefined : p.outline!.map((item, index) => {
    const section = p.sections?.[index];
    const figure = (section as { figure?: Figure } | null)?.figure;
    const text = section ? [
      ...(section.paragraphs ?? []).map(paragraph => paragraph.text),
      ...(section.tables ?? []).map(table => JSON.stringify(table)),
      figure ? '[Figure] ' + figure.caption : '',
    ].join('\n') : '[EMPTY]';
    return { heading: item.heading.slice(0, 200), text: text.slice(0, 16000) };
  });
  const context = deck ? undefined : {
    title: p.title.slice(0, 400), brief: p.ro?.instructions || '', language: p.ro?.language || 'English',
    headings: p.ro?.requiredHeadings || [], references: p.sources.slice(0, 40).map(source => source.title.slice(0, 300)),
    cover: JSON.stringify(p.cover || {}).slice(0, 2000), hasCoverImage: !!p.coverImage,
  };
  const plannerItems = deck
    ? items
    : displaySections(
        p.outline!.map((o, i) => p.sections?.[i]?.heading || o.heading),
        p.docFormat || DEFAULT_FORMAT,
        p.ro?.language === 'Arabic',
      ).map(s => s.plannerItem);
  let imageNumber = 0;
  const response = await post('edit/understand', {
    batch: !deck, context, message, kind: p.kind, items: plannerItems, history, excerpts,
    selected: selected === null ? null : selected + 1, state,
    files: filesFor(p), attachments: attachments.map(({ name, text, image }) => ({name, text: image ? '[Image ' + (++imageNumber) + ']' : text})), ...(image ? { image } : {}),
  }, ctx.signal);
  if (deck) return executeStep(ctx, response, message, selected, image, edit);
  if (!response.steps?.length) throw new Error('حدّث الصفحة عشان تكمل التعديل على الإصدار الجديد.');
  const steps: EditStep[] = response.steps;
  if (approved && history.length) {
    const proposal = history.map(m => m.content).join(' ');
    const allowed = steps.filter(step => {
      if (['cover', 'clear_cover_image', 'cover_image'].includes(step.action)) return /غلاف|كافر|كفر|cover|title page/i.test(proposal);
      if (step.action === 'remove') return /احذف|أحذف|حذف|نشيل|أشيل|remove|delete/i.test(proposal);
      return true;
    });
    if (!allowed.length) throw new Error('حدّد التعديل اللي تقصده من الاقتراح الأخير.');
    steps.splice(0, steps.length, ...allowed);
  }
  const additions = steps.filter(step => step.action === 'add');
  // The planner sometimes returns the conclusion number as an "after" index.
  // Resolve explicit placement against the original headings before any mutation.
  if (additions.length === 1) {
    const placement = approved ? history.slice(-2).map(m => m.content).join(' ') : message;
    if (/قبل\s+(?:قسم\s+)?(?:ال)?(?:خاتم[هة]|خلاص[هة])|before\s+(?:the\s+)?conclusions?\b/i.test(placement)) {
      const conclusion = items.findIndex(heading => /\bconclusions?\b|خاتم[هة]|خلاص[هة]/i.test(heading));
      if (conclusion < 0) throw new Error('مش لاقي الخاتمة. حدّد رقم الجزء اللي أضيف قبله.');
      additions[0].targets = [conclusion];
    }
  }
  return editResearch(ctx, steps, selected, attachments);
}

type Attachment = { name: string; text: string; image?: string };

async function editResearch(ctx: Ctx, steps: EditStep[], selected: number | null, attachments: Attachment[]) {
  const original = { ...ctx.get() };
  const draft = structuredClone({ ...original, history: [] });
  const order = draft.outline!.map((_, i) => i + 1);
  const inserted = new Map<number, number>();
  const images = attachments.flatMap(file => file.image ? [file.image] : []);
  const reports: string[] = [];
  const files = new Set<string>();
  const requested = steps.flatMap(step => step.files);
  const staged: Ctx = {
    ...ctx,
    staging: true,
    get: () => draft,
    update: fn => fn(draft),
    say: (text, tone, buttons) => {
      if (tone === 'error') throw new Error(text);
      reports.push(text);
      buttons?.forEach(button => files.add(button));
    },
  };
  let changed = false;
  let focusToken: number | null = null;
  const rtl = draft.ro?.language === 'Arabic';
  for (const [index, step] of steps.entries()) {
    ctx.signal.throwIfAborted();
    ctx.progress(`بنفّذ طلبك · ${index + 1} من ${steps.length}`);
    if (step.action === 'answer') {
      reports.push(step.reply);
      continue;
    }
    if (step.action === 'send_files') {
      reports.push('اختار صيغة التحميل.');
      (step.files.length ? step.files : filesFor(draft)).forEach(file => files.add(file));
      continue;
    }
    const target = (number: number) => {
      if (number === 0 && step.action === 'add') return 0;
      const pos = order.indexOf(number);
      if (pos < 0) throw new Error('القسم المطلوب اتشال أو رقمه غير صحيح.');
      return pos + 1;
    };
    const targets = step.targets.map(target);
    if (step.action === 'add') {
      const anchor = step.targets[0] ?? original.outline!.length;
      const last = inserted.get(anchor);
      if (last !== undefined) targets[0] = order.indexOf(last) + 1;
      inserted.set(anchor, -index - 1);
    }
    const image = images[(step.imageIndex || 1) - 1];
    if (['add', 'revise', 'restyle', 'cover'].includes(step.action) && !step.instruction.trim())
      throw new Error('محتاج تفاصيل أكتر عن التعديل المطلوب.');
    if (step.action === 'references_page') {
      draft.docFormat = { ...DEFAULT_FORMAT, ...draft.docFormat, referencesPage: true };
      reports.push('المراجع في صفحة مستقلة عند توفرها.');
    } else if (step.action === 'cover_image' || step.action === 'clear_cover_image') {
      if (step.action === 'cover_image' && !image) throw new Error('ارفع صورة الغلاف مع الطلب.');
      draft.coverImage = step.action === 'cover_image' ? image : null;
      reports.push(draft.coverImage ? 'أضفت صورة الغلاف.' : 'شلت صورة الغلاف.');
    } else {
      if (step.action === 'remove' && (!targets.length || targets.length >= order.length))
        throw new Error('حدّد الأقسام المطلوب حذفها وسيب قسم واحد على الأقل.');
      if (step.action === 'insert_image' && (!image || targets.length !== 1 || !draft.sections?.[targets[0]-1]))
        throw new Error('ارفع الصورة وحدّد قسم مكتوب عشان أضيفها.');
      const action = step.action === 'insert_image' ? 'pick_image' : step.action;
      const currentSelection = selected === null || !order.includes(selected + 1) ? null : target(selected + 1) - 1;
      const edit = { editRequest: step.instruction, editMaterials: attachments.map(({ name, text }) => ({ name, text })) };
      await executeStep(staged, { ...step, action, targets }, step.instruction, currentSelection,
        step.action === 'insert_image' ? image : undefined, edit);
      if (step.action === 'pick_image') continue;
      if (action === 'add') {
        const insertAt = targets[0] ?? order.length;
        order.splice(insertAt, 0, -index - 1);
        const visibleAfter = displaySections(
          draft.outline!.map((o, i) => draft.sections?.[i]?.heading || o.heading),
          draft.docFormat || DEFAULT_FORMAT,
          rtl,
        );
        const addedSec = draft.sections?.[insertAt];
        const meta = visibleAfter[insertAt];
        if (addedSec && meta) {
          focusToken = order[insertAt];
          const excerpt = sectionExcerpt(addedSec);
          const ref = formatVisibleSectionRef(meta, rtl);
          reports.push(rtl
            ? `أضفت ${ref}${excerpt ? `: «${excerpt}»` : '.'}`
            : `Added ${ref}${excerpt ? `: "${excerpt}"` : '.'}`);
        }
      }
      if (action === 'revise') {
        const visibleAfter = displaySections(
          draft.outline!.map((o, i) => draft.sections?.[i]?.heading || o.heading),
          draft.docFormat || DEFAULT_FORMAT,
          rtl,
        );
        const revised = targets
          .map(t => t - 1)
          .filter(i => i >= 0 && i < draft.outline!.length && Boolean(draft.sections?.[i]));
        if (revised.length) {
          focusToken = order[revised[0]];
          for (const idx of revised) {
            const meta = visibleAfter[idx];
            const excerpt = sectionExcerpt(draft.sections?.[idx]);
            const ref = formatVisibleSectionRef(meta, rtl);
            reports.push(rtl
              ? `عدّلت ${ref}${excerpt ? `: «${excerpt}»` : '.'}`
              : `Updated ${ref}${excerpt ? `: "${excerpt}"` : '.'}`);
          }
        }
      }
      if (action === 'remove') for (const n of targets.sort((a,b) => b-a)) order.splice(n-1, 1);
    }
    changed = true;
  }
  ctx.signal.throwIfAborted();
  if (changed) {
    if (ctx.get().history !== original.history || ctx.get().outline !== original.outline)
      throw new Error('فيه تعديل أحدث. راجع النسخة الحالية واطلب التعديل تاني.');
    if (draft.sections?.length !== order.length || draft.outline?.length !== order.length)
      throw new Error('ترتيب الأقسام محتاج مراجعة. احتفظت بالمسودة السابقة.');
    if (draft.ro && draft.sections?.every(Boolean)) reports.push(...researchReview(draft));
    snapshot(ctx, 'تعديلات المحادثة');
    ctx.update(project => {
      const { history, messages, status, progress, updatedAt, ...document } = draft;
      Object.assign(project, document);
    });
    const finalFocus = focusToken !== null ? order.indexOf(focusToken) : -1;
    if (finalFocus >= 0 && typeof window !== 'undefined')
      window.dispatchEvent(new CustomEvent('mia-focus-section', { detail: finalFocus }));
    if (!requested.length) files.add('premium_pdf');
  }
  ctx.progress('');
  const buttons = requested.length ? [...new Set([...requested, ...[...files].filter(f => f.startsWith('pick_image:'))])] : [...files];
  ctx.say(reports.join('\n'), changed ? 'success' : undefined, buttons);
}

async function executeStep(ctx: Ctx, plan: EditStep, message: string, selected: number | null,
  image: string | undefined, edit: { editRequest: string; editMaterials: Attachment[] }) {
  const p = ctx.get();
  const deck = p.kind === 'deck';
  const items = deck ? p.slides!.map(s => s.plan.title) : p.outline!.map(o => o.heading);
  if (plan.action === 'answer') { ctx.progress(''); return ctx.say(plan.reply); }
  if (plan.action === 'send_files') { ctx.progress(''); return ctx.say(plan.reply || 'الملفات جاهزة، دوس على الزرار اللي تحت:', 'success', plan.files?.length ? plan.files : filesFor(p)); }
  if (plan.action === 'cover') return editCover(ctx, message, plan.instruction);
  if (plan.action === 'pick_image') {
    ctx.progress('');
    const t = Math.max(0, Math.min(items.length - 1, (plan.targets[0] || (selected ?? 0) + 1) - 1));
    if (image && deck) { placeImage(ctx, [t], image); return; }
    if (image && p.sections?.[t]) {
      const bitmap = await createImageBitmap(await (await fetch(image)).blob());
      const { width, height } = bitmap;
      bitmap.close();
      ctx.signal.throwIfAborted();
      snapshot(ctx, 'إضافة صورة للبحث');
      ctx.update(q => {
        const section = q.sections?.[t];
        if (section) q.sections![t] = Object.assign({}, section, { figure: { data: image, caption: '', credit: '', width, height } });
      });
      return ctx.say('أضفت الصورة في قسم ' + items[t] + '.', 'success', ['classic_pdf', 'word', 'premium_pdf']);
    }
    return ctx.say(`${plan.reply || 'اختار الصورة اللي تعجبك:'}\nدوس على الزرار، هتلاقي صور مرخّصة للموضوع، أو ارفع صورة من موبايلك.`, 'success', ['pick_image:' + t]);
  }

  const targets: number[] = plan.targets.filter((n: number) => n >= 1 && n <= items.length).map((n: number) => n - 1);

  if (plan.action === 'remove') {
    if (!targets.length) return ctx.say('مش واضح أشيل أنهي واحد. قولّي الرقم.');
    if (!deck && targets.some(i => p.ro?.requiredHeadings?.includes(items[i]))) {
      ctx.progress('');
      return ctx.say('القسم ده من العناوين المطلوبة في تعليمات الدكتور. عدّل محتواه من غير حذف العنوان.', 'error');
    }
    snapshot(ctx, 'حذف ' + targets.map(t => t + 1).join('، '));
    ctx.update(q => {
      const keep = (_: unknown, i: number) => !targets.includes(i);
      if (deck) q.slides = q.slides!.filter(keep);
      else { q.sections = q.sections!.filter(keep); q.outline = q.outline!.filter(keep); }
    });
    if (deck) await redraw(ctx);
    ctx.progress('');
    return ctx.say('اتشال ✅ (لو عاوز ترجّعه اكتب "تراجع").', 'success');
  }

  if (plan.action === 'add') {
    if (deck && items.length >= 50) throw new Error('العرض وصل لـ٥٠ شريحة. عدّل شريحة موجودة.');
    const after = Math.min(items.length, Math.max(0, plan.targets[0] ?? items.length));
    snapshot(ctx, 'إضافة');
    if (deck) {
      ctx.update(q => q.slides!.splice(after, 0, { plan: { title: plan.instruction.slice(0, 60), layout: 'cards', keyMessage: plan.instruction, content: plan.instruction, custom: false }, html: '', notes: '', status: 'waiting' }));
      ctx.progress('بصمم الشريحة الجديدة…');
      await fillBatch(ctx, [after], 'Create this new slide. Choose the best layout for it: ' + plan.instruction);
      if (image) placeImage(ctx, [after], image);
      await redraw(ctx);
    } else {
      if (items.length >= 14) return ctx.say('البحث وصل لـ١٤ قسم. اختار قسم موجود عشان تضيف المحتوى جوّاه.', 'error');
      const words = Math.round((ctx.get().outline!.reduce((n, o) => n + o.words, 0) / ctx.get().outline!.length));
      ctx.update(q => { q.outline!.splice(after, 0, { heading: (plan.heading?.trim() || plan.instruction).slice(0, 200), focus: plan.instruction.slice(0, 600), words }); q.sections!.splice(after, 0, null); });
      ctx.progress('بكتب الجزء الجديد…');
      await writeSection(ctx, after, distribute(ctx.get().sources, 1, 12)[0], plan.instruction, edit);
    }
    ctx.progress('');
    const label = deck ? 'الشريحة' : 'قسم «' + ctx.get().sections![after]!.heading + '»';
    return ctx.say(`أضفت ${label} في مكان رقم ${after + 1}.`, 'success');
  }

  if (plan.action === 'more_sources') {
    if (deck || p.ro!.sourceMode === 'none') { ctx.progress(''); return ctx.say('المسار ده معمول من غير مراجع. ابدأ بحث جديد واختار "مصادر علمية" لو عاوز مراجع.'); }
    ctx.progress('بدوّر على مراجع إضافية…');
    const r = await post('sources', { queries: p.queries!.slice(0, 5), mode: p.ro!.sourceMode, recentYears: p.ro!.recentYears, want: Math.min(40, p.sources.length + 12) }, ctx.signal);
    snapshot(ctx, 'مراجع إضافية');
    ctx.update(q => { q.sources = r.sources; });
    const per = distribute(r.sources, p.outline!.length, 10);
    let done = 0;
    const failures = await pool(p.outline!.map((_, i) => i), 4, async i => { await writeSection(ctx, i, per[i], plan.instruction || 'Integrate the additional sources and cite more of them.'); ctx.progress(`بدمج المراجع الجديدة… ${++done}/${p.outline!.length}`); });
    if (failures.length) throw failures[0];
    return finishResearch(ctx, 0);
  }

  if (deck && plan.action === 'restyle') {
    ctx.progress('بغيّر التنسيق…');
    const st = await post('deck/style', { instruction: message, current: { ...(p.style || DEFAULT_STYLE) } }, ctx.signal);
    const pair = FONT_PAIRS.find(f => f.id === st.fonts);
    const before = { ...DEFAULT_STYLE, ...(p.style || {}) };
    const after = { ...before, ...(st.palette ? { palette: st.palette } : {}), ...(pair ? { headingFont: pair.heading, bodyFont: pair.body } : {}), titleScale: st.titleScale, bodyScale: st.bodyScale, showNumbers: st.showNumbers };
    const changes: string[] = [];
    if (after.palette !== before.palette) changes.push('الألوان: ' + (PALETTES.find(x => x.id === after.palette)?.name || 'الأصلية'));
    if (after.headingFont !== before.headingFont) changes.push('الخط: ' + after.headingFont);
    if (Math.abs(after.titleScale - before.titleScale) > 0.01) changes.push(`حجم العناوين ${Math.round(before.titleScale * 100)}% ← ${Math.round(after.titleScale * 100)}%`);
    if (Math.abs(after.bodyScale - before.bodyScale) > 0.01) changes.push(`حجم النص ${Math.round(before.bodyScale * 100)}% ← ${Math.round(after.bodyScale * 100)}%`);
    if (after.showNumbers !== before.showNumbers) changes.push(after.showNumbers ? 'أرقام الشرايح ظاهرة' : 'أرقام الشرايح مخفية');
    ctx.progress('');
    if (!changes.length) {
      ctx.progress('بصمم التعديل…');
      const free = await applyCss(ctx, message);
      ctx.progress('');
      if (!free.changes.length) return ctx.say(`مقدرتش أنفّذ الطلب ده، فما غيّرتش حاجة.${free.unsupported ? `\n⚠️ ${free.unsupported}` : ''}`, 'error');
      return ctx.say(`اتغيّر فعلًا ✅\n${free.changes.map(c => '- ' + c).join('\n')}${free.unsupported ? `\n⚠️ مقدرش أعمل: ${free.unsupported}` : ''}\nشوف الشرايح، ولو مش عاجبك اكتب "تراجع".`, 'success');
    }
    await applyStyle(ctx, q => { q.style = after; }, 'تنسيق');
    const customN = ctx.get().slides!.filter(s => s.custom).length;
    return ctx.say(`اتغيّر فعلًا ✅\n${changes.map(c => '- ' + c).join('\n')}${customN ? `\n(الشرايح المصممة خصيصًا (${customN}) بتاخد الألوان والخط الجديد، بس حجم الخط فيها يتغيّر لما تطلب تعديلها هي.)` : ''}`, 'success');
  }

  // revise
  const all = items.map((_, i) => i);
  if (!deck && plan.action === 'revise' && !targets.length && selected === null) {
    ctx.progress('');
    return ctx.say('حدد القسم اللي عايز تعدّله عشان أطبّق طلبك عليه.', 'error');
  }
  const list = plan.action === 'restyle' || !targets.length ? (selected !== null && plan.action !== 'restyle' ? [selected] : all) : targets;
  if (!deck && plan.action === 'restyle') {
    ctx.progress('بظبط التنسيق…');
    const cur = { ...DEFAULT_FORMAT, ...(p.docFormat || {}), citationStyle: p.ro!.citationStyle, ...(p.docStyle || DEFAULT_DOC_STYLE) };
    const f = await post('doc/format', { instruction: message, current: cur }, ctx.signal);
    const d0 = { ...DEFAULT_FORMAT, ...(p.docFormat || {}) };
    const d = { ...d0 };
    if (f.numbering) d.numbering = f.numbering;
    if (f.lineSpacing) d.lineSpacing = f.lineSpacing;
    if (f.margins) d.margins = f.margins;
    if (f.pageNumber) d.pageNumber = f.pageNumber;
    if (f.toc) d.toc = f.toc === 'on';
    if (f.abstract) d.abstract = f.abstract === 'on';
    if (f.header) d.header = f.header;
    const st0 = { ...DEFAULT_DOC_STYLE, ...(p.docStyle || {}) };
    const st = { ...st0, ...(f.size ? { size: f.size } : {}), ...(f.theme ? { theme: f.theme } : {}) };
    const L: Record<string, string> = { padded: '01', decimal: '1', roman: 'I', letters: 'أ / A', none: 'من غير ترقيم', auto: 'تلقائي', '1.15': 'مفرد', '1.5': '1.5', '2': 'دبل', narrow: 'ضيقة', normal: 'عادية', wide: 'واسعة', end: 'في الطرف', center: 'في النص', start: 'الطرف التاني', compact: 'صغير', large: 'كبير', modern: 'طبي عصري', academic: 'أكاديمي', clinical: 'هادي', elegant: 'فخم' };
    const changes: string[] = [];
    if (d.numbering !== d0.numbering) changes.push('ترقيم العناوين: ' + L[d.numbering]);
    if (d.lineSpacing !== d0.lineSpacing) changes.push('المسافة بين السطور: ' + L[d.lineSpacing]);
    if (d.margins !== d0.margins) changes.push('الهوامش: ' + L[d.margins]);
    if (d.pageNumber !== d0.pageNumber) changes.push(d.pageNumber === 'none' ? 'رقم الصفحة: مخفي' : 'رقم الصفحة: ' + L[d.pageNumber]);
    if (d.toc !== d0.toc) changes.push(d.toc ? 'صفحة الفهرس: ظاهرة' : 'صفحة الفهرس: اتشالت');
    if (d.abstract !== d0.abstract) changes.push(d.abstract ? 'الـ Abstract: ظاهر' : 'الـ Abstract: اتشال');
    if (d.header !== d0.header) changes.push('الهيدر: ' + d.header);
    if (f.citationStyle && f.citationStyle !== p.ro!.citationStyle) changes.push('نظام المراجع: ' + f.citationStyle);
    if (st.size !== st0.size) changes.push('حجم الخط: ' + L[st.size]);
    if (st.theme !== st0.theme) changes.push('ستايل الـ PDF: ' + L[st.theme]);
    let free = { changes: [] as string[], unsupported: f.unsupported as string };
    if (!changes.length || f.unsupported) { ctx.progress('بصمم التعديل…'); free = await applyCss(ctx, message); }
    ctx.progress('');
    if (!changes.length && !free.changes.length) return ctx.say(`مقدرتش أنفّذ الطلب ده، فما غيّرتش أي حاجة.${free.unsupported ? `\n⚠️ مش مدعوم: ${free.unsupported}` : ''}\nجرّب تقولها بشكل تاني، أو افتح 🎨 شكل الـ PDF واختار بنفسك.`, 'error');
    if (!changes.length) return ctx.say(`اتغيّر فعلًا ✅\n${free.changes.map(c => '- ' + c).join('\n')}${free.unsupported ? `\n⚠️ مقدرش أعمل: ${free.unsupported}` : ''}\nالتغيير بيظهر في **PDF التصميم (صور فقط)**:`, 'success', ['premium_pdf']);
    f.unsupported = free.changes.length ? free.unsupported : f.unsupported;
    changes.push(...free.changes);
    snapshot(ctx, 'تنسيق البحث');
    ctx.update(q => { q.docFormat = { ...d, css: q.docFormat?.css ?? d.css }; q.docStyle = st; if (f.citationStyle) q.ro = { ...q.ro!, citationStyle: f.citationStyle }; });
    const fixed = d.lineSpacing !== 'auto' && d.lineSpacing !== d0.lineSpacing;
    return ctx.say(`اتغيّر فعلًا ✅\n${changes.map(c => '- ' + c).join('\n')}${fixed ? '\n(مع المسافة الثابتة عدد الصفحات ممكن يختلف عن اللي طلبته.)' : ''}${f.unsupported ? `\n⚠️ مقدرش أعمل: ${f.unsupported}` : ''}\nحمّل الملف من الزرار ده عشان تشوف التغيير:`, 'success', ['classic_pdf', 'word', 'premium_pdf']);
  }
  snapshot(ctx, 'تعديل ' + list.map(i => i + 1).join('، '));
  let done = 0;
  ctx.progress(`بعدّل… 0/${list.length}`);
  const errors = deck
    ? await pool([...chunks(list.filter(i => !ctx.get().slides![i].custom), 4).map(b => () => fillBatch(ctx, b, plan.instruction)), ...list.filter(i => ctx.get().slides![i].custom).map(i => () => designBatch(ctx, [i], plan.instruction))], 4, async job => { await job(); ctx.progress(`بعدّل… ${(done = Math.min(list.length, done + 1))}/${list.length}`); })
    : await pool(list, 4, async i => { await writeSection(ctx, i, distribute(ctx.get().sources, ctx.get().outline!.length)[i], plan.instruction, edit); ctx.progress(`بعدّل… ${++done}/${list.length}`); });
  if (deck && image && !errors.length) placeImage(ctx, [list[0]], image);
  ctx.progress('');
  if (errors.length && !deck) throw errors[0];
  if (errors.length) ctx.say(`اتعدّل ${list.length - errors.length} من ${list.length}. الباقي وقف: ${(errors[0] as Error).message}`, 'error');
  else ctx.say(`اتعدّل ✅ ${deck ? 'شريحة' : 'جزء'} ${list.map(i => i + 1).join('، ')}. (اكتب "تراجع" لو عاوز النسخة القديمة)`, 'success');
}

export { ar as isArabic };
