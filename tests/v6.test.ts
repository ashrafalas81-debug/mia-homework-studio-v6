import { expect, it, vi } from 'vitest';
import { app } from '../server/app';
import { _resetMemoryQuotasForTest } from '../server/quota';
import { planBudget, sanitizeSlideHtml } from '../server/v6';
import { distribute } from '../src/v6/engine';
import type { ResearchOptions, V6Project } from '../src/v6/types';
import { mockSources } from '../server/mock';

const env = { ALLOW_LOCAL_MODE: 'true', MIA_MOCK_AI: 'true' } as any;
const call = (path: string, body: any) => app.fetch(new Request('http://x/api/v6/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), env);
const ro: ResearchOptions = { path: 'research', topic: 'rotator cuff', sourceMode: 'scientific', pages: 10, language: 'English', level: 'UG', citationStyle: 'APA', minRefs: 10, recentYears: 10, extras: ['tables'], instructions: '' };

it('sizes the body so the PDF reaches the requested page count', () => {
  expect(planBudget({ pages: 10, sourceMode: "scientific", minRefs: 10 })).toBe(7 * 345);
  expect(planBudget({ pages: 12, sourceMode: "scientific", minRefs: 20 })).toBe(8 * 345);
  expect(planBudget({ pages: 5, sourceMode: 'none', minRefs: 0 })).toBe(3 * 345);
});

it('forces section word targets to add up to the page budget', async () => {
  const r = await call('research/plan', ro);
  const j: any = await r.json();
  expect(r.status).toBe(200);
  const sum = j.sections.reduce((n: number, s: any) => n + s.words, 0);
  expect(Math.abs(sum - planBudget(ro as any))).toBeLessThan(j.sections.length * 2);
});

it('drops citations that do not name a supplied real source', async () => {
  const mock = await import('../server/mock');
  const spy = vi.spyOn(mock, 'mockAI').mockReturnValueOnce({ id: 'x', heading: 'Intro', paragraphs: [{ text: 'a', sourceIds: ['pmid:40000000', 'pmid:99999999'] }], tables: [], diagram: null });
  const src = mockSources(2);
  const r = await call('research/section', { options: ro, title: 't', outline: ['Intro'], section: { heading: 'Intro', focus: 'f', words: 200 }, index: 0, sourceIds: src.map(s => s.id), sources: src });
  const j: any = await r.json();
  expect(j.section.paragraphs[0].sourceIds).toEqual(['pmid:40000000']);
  expect(j.section.id).toBe('s1');
  spy.mockRestore();
});

it('understands an edit request and keeps targets inside the document', async () => {
  const r = await call('edit/understand', { message: 'الجزء 3 ناشف زوّد أمثلة', kind: 'research', items: ['A', 'B', 'C'], history: [], selected: null });
  const j: any = await r.json();
  expect(j.action).toBe('revise');
  expect(j.targets).toEqual([3]);
});

it('plans layouts and fills structured slide content with the cheap writer', async () => {
  const plan: any = await (await call('deck/plan', { topic: 'ACL', content: '', slides: 8, language: 'English', style: 'modern', imagery: 'mixed', notes: true, audience: 'students', premium: false, sources: [] })).json();
  expect(plan.slides).toHaveLength(8);
  expect(plan.slides[0].layout).toBe('cover');
  expect(plan.slides.every((s: any) => s.custom === false)).toBe(true);
  const r: any = await (await call('deck/fill', { language: 'English', audience: 's', notes: true, imagery: 'mixed', deckTitle: plan.title, slides: plan.slides.slice(0, 3) })).json();
  expect(r.slides).toHaveLength(3);
  expect(r.slides[1].items.length).toBeGreaterThan(1);
});

it('premium marks only some slides for bespoke design and keeps them safe', async () => {
  const plan: any = await (await call('deck/plan', { topic: 'ACL', content: '', slides: 8, language: 'English', style: 'modern', imagery: 'mixed', notes: true, audience: 'students', premium: true, sources: [] })).json();
  expect(plan.slides.some((s: any) => s.custom)).toBe(true);
  const theme = { bg: '#000000', surface: '#111111', text: '#ffffff', muted: '#aaaaaa', accent: '#00aaaa', accent2: '#8800ff', headingFont: 'Montserrat', bodyFont: 'Inter' };
  const r: any = await (await call('deck/design', { options: { topic: 'ACL', slides: 8, language: 'English', style: 'modern', imagery: 'mixed', notes: true, audience: 'students' }, title: plan.title, theme, total: 8, start: 3, slides: [{ ...plan.slides[3], kind: 'concept' }] })).json();
  expect(r.slides[0].html).toContain('s4');
});

it('maps a visual chat request to free style settings', async () => {
  const r: any = await (await call('deck/style', { instruction: 'كبّر العناوين وخليها أغمق', current: { titleScale: 1, bodyScale: 1, showNumbers: true } })).json();
  expect(r.palette).toBe('navy');
  expect(r.titleScale).toBeCloseTo(1.15);
});

it('strips scripts, handlers and remote resources from AI slide HTML', () => {
  const h = sanitizeSlideHtml(`<style>@import url(http://evil);.a{background:url(https://x/y.png)}</style><section class="slide"><script>alert(1)</script><img src="https://evil/x.png" onerror="alert(2)"><a href="javascript:alert(3)">x</a></section>`, 4);
  expect(h).not.toMatch(/script|onerror|https?:|@import|javascript/i);
  expect(h).toContain('s4');
});

it('spreads different sources across sections', () => {
  const parts = distribute(mockSources(12), 6, 6);
  expect(new Set(parts.flat().map(s => s.id)).size).toBe(12);
  expect(parts.every(p => p.length === 6)).toBe(true);
});

it('enforces the daily research limit on the shared local anonymous bucket with a clear Arabic message', async () => {
  _resetMemoryQuotasForTest();
  const e = { ...env, DAILY_RESEARCH_LIMIT: '2' };
  const go = (ip: string) => app.fetch(new Request('http://x/api/v6/research/plan', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(ro) }), e);
  expect((await go('9.9.9.9')).status).toBe(200);
  expect((await go('8.8.8.8')).status).toBe(200);
  const r = await go('1.1.1.1');
  expect(r.status).toBe(429);
  expect(((await r.json()) as any).message).toContain('الحد اليومي');
});

it('maps formatting requests to settings and admits what it cannot do', async () => {
  const r: any = await (await call('doc/format', { instruction: 'عاوز الترقيم روماني والمسافة دبل ومرجع فانكوفر وضيف حواشي', current: {} })).json();
  expect(r.numbering).toBe('roman');
  expect(r.lineSpacing).toBe('2');
  expect(r.citationStyle).toBe('Vancouver');
  expect(r.unsupported).toContain('الحواشي');
});

it('answers "why are you stuck" from the real job state', async () => {
  const r: any = await (await call('edit/understand', { message: 'انت معلق ليه؟', kind: 'deck', items: ['a', 'b'], history: [], selected: null, state: { status: 'error', progress: '', lastError: 'ضغط على الخدمة', done: 7, total: 12 } })).json();
  expect(r.action).toBe('answer');
  expect(r.reply).toContain('7');
});

it('keeps only safe, scoped CSS from the free design layer', async () => {
  const { sanitizeCss } = await import('../server/v6');
  const css = sanitizeCss('.mp .hdr{color:red} body{display:none} .mp p{background:url(https://evil/x.png)} @import url(x); .mp .ftr{position:fixed}', 'doc');
  expect(css).toContain('.mp .hdr{color:red}');
  expect(css).not.toMatch(/body|https|@import|fixed/);
  expect(sanitizeCss('.t h2{color:red} .mp p{x:y}', 'deck')).toBe('.t h2{color:red}');
});

const researchProject = (fields: Partial<V6Project>): V6Project => ({
  id: 'research-test', kind: 'research', title: 'Research', createdAt: '', updatedAt: '',
  status: 'working', progress: '', messages: [], sources: [],
  cover: { student: '', university: '', faculty: '', course: '', professor: '', date: '' },
  ...fields,
});

it('keeps table-only citations in the document reference order and reports a short bibliography', async () => {
  const { projectReferences, researchReview } = await import('../src/v6/researchReview');
  const [first, second] = mockSources(2);
  const doc = researchProject({
    ro: { ...ro, minRefs: 3 },
    sources: [first, second],
    sections: [{
      id: 's1', heading: 'Results', paragraphs: [{ text: 'Observation.', sourceIds: [second.id] }],
      tables: [{ title: 'Evidence', headers: ['Outcome'], rows: [['Pain']], sourceIds: [first.id] }],
      diagram: null,
    }],
    citationReview: { s1: 1 },
  });
  expect(projectReferences(doc).map(s => s.id)).toEqual([second.id, first.id]);
  expect(researchReview(doc)).toEqual([
    'The draft cites 2 of the 3 requested references.',
    'Unmatched citations were removed. Check the evidence before submitting.',
  ]);
});

it('passes through the tail of accepted instructions and lab data and flags unmatched table citations', async () => {
  const mock = await import('../server/mock');
  const spy = vi.spyOn(mock, 'mockAI').mockReturnValueOnce({
    id: 's1', heading: 'Results', paragraphs: [{ text: 'Observation.', sourceIds: [] }],
    tables: [{ title: 'Evidence', headers: ['Outcome'], rows: [['Pain']], sourceIds: ['pmid:99999999'] }],
    diagram: null, keyPoint: '',
  });
  try {
    const r = await call('research/section', {
      options: { ...ro, path: 'lab', instructions: 'a'.repeat(12500) + 'FINAL_REQUIREMENT', labData: 'b'.repeat(7000) + 'FINAL_MEASUREMENT' },
      title: 'Methods and results', outline: ['Results'], section: { heading: 'Results', focus: 'Results', words: 200 },
      index: 0, sourceIds: [], sources: [],
    });
    const result = await r.json();
    expect(r.status).toBe(200);
    expect(result.section.tables[0].sourceIds).toEqual([]);
    expect(result.droppedCitations).toBe(1);
    const input = JSON.parse(spy.mock.calls[0][2]);
    expect(input.professorInstructions).toMatch(/FINAL_REQUIREMENT$/);
    expect(input.labData).toMatch(/FINAL_MEASUREMENT$/);
  } finally {
    spy.mockRestore();
  }
});

it('rejects an incomplete PowerPoint plan instead of delivering a shorter deck', async () => {
  const mock = await import('../server/mock');
  const spy = vi.spyOn(mock, 'mockAI').mockReturnValueOnce({
    title: 'Shoulder', subtitle: '', slides: [],
  });
  try {
    const r = await call('deck/plan', {
      topic: 'Shoulder mechanics', content: '', slides: 8, language: 'English', style: 'clinical',
      imagery: 'mixed', notes: true, audience: 'Students', premium: false, sources: [],
    });
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe('INVALID_OUTPUT');
  } finally {
    spy.mockRestore();
  }
});

it('resumes a planned research job without asking the planner again', async () => {
  const { resumeResearch } = await import('../src/v6/engine');
  const project = researchProject({
    ro: { ...ro, sourceMode: 'none' }, title: 'Research',
    outline: [{ heading: 'Results', focus: 'Results', words: 200 }], sections: [null],
    queries: [], sources: [],
  });
  const fetcher = vi.fn(async (input: string, init: RequestInit) => {
    expect(input).toBe('/api/v6/research/section');
    expect(JSON.parse(String(init.body)).index).toBe(0);
    return Response.json({ section: { id: 's1', heading: 'Results', paragraphs: [{ text: 'Observation.', sourceIds: [] }], tables: [], diagram: null } });
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    await resumeResearch({
      get: () => project, update: update => update(project),
      say: vi.fn(), progress: vi.fn(), signal: new AbortController().signal,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(project.status).toBe('ready');
    expect(project.sections?.[0]?.id).toBe('s1');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps the confirmed assignment headings in order and protects them during section edits', async () => {
  const options = { ...ro, assignment: true, requiredHeadings: ['Clinical comparison', 'Reflection'], instructions: 'Compare two approaches then reflect.' };
  const result = await call('research/plan', options);
  expect(result.status).toBe(200);
  const plan = await result.json() as { sections: { heading: string; focus: string; words: number }[] };
  expect(plan.sections.map(s => s.heading)).toEqual(options.requiredHeadings);
  const revision = await call('research/section', {
    options, title: 'Assignment', outline: options.requiredHeadings, section: plan.sections[0], index: 0,
    sourceIds: [], sources: [], instruction: 'Revise the comparison', editRequest: 'Use this rubric',
    editMaterials: [{name: 'rubric.txt', text: 'Include two approaches.'}],
    previous: { id: 'existing-section', heading: options.requiredHeadings[0], paragraphs: [{text:'Prior comparison',sourceIds:[]}], tables: [], diagram: null },
  });
  expect(revision.status).toBe(200);
  expect(await revision.json()).toMatchObject({ section: { id: 'existing-section', heading: options.requiredHeadings[0] } });
});

it('accepts planning for a forty-slide deck', async () => {
  const r = await call('deck/plan', { topic: 'Learning strategies', content: '', slides: 40, language: 'English', style: 'modern', imagery: 'diagrams', notes: true, audience: 'students', premium: true, sources: [] });
  expect(r.status).toBe(200);
  expect((await r.json() as { slides: unknown[] }).slides).toHaveLength(40);
});

it('rejects a generated ending that misses the confirmed conclusion bullet count', async () => {
  const mock = await import('../server/mock');
  const spy = vi.spyOn(mock, 'mockAI').mockReturnValueOnce({
    id: 's1', heading: 'Conclusion', paragraphs: [{ text: 'A conclusion without its required points.', sourceIds: [] }],
    tables: [], diagram: null, keyPoint: '',
  });
  try {
    const r = await call('research/section', { options: { ...ro, conclusionPoints: 3 }, title: 't', outline: ['Conclusion'],
      section: { heading: 'Conclusion', focus: 'Summarize', words: 200 }, index: 0, sourceIds: [], sources: [] });
    expect(r.status).toBe(502);
    expect(await r.json()).toMatchObject({ error: 'INVALID_OUTPUT' });
  } finally { spy.mockRestore(); }
});

it('prefers a timeline or diagram for spaced recall and a precise anatomy query for shoulder instability', async () => {
  const { visualPlan } = await import('../src/v6/visualPlan');
  const recall = visualPlan({ title: 'Case-Based Spaced Recall', keyMessage: 'Repeat the question at increasing intervals', layout: 'image_points', content: '', custom: false });
  expect(recall.mode).toBe('diagram');
  const anatomy = visualPlan({ title: 'Shoulder instability', keyMessage: 'Identify the glenoid', layout: 'image_points', content: '', custom: false });
  expect(anatomy).toMatchObject({ mode: 'image', query: expect.stringContaining('glenoid humeral head') });
});

it('does not send reverse search images to Google without configured credentials', async () => {
  const response = await call('images/reverse', { content: 'aGVsbG8gd29ybGQh' });
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: 'VISION_NOT_CONFIGURED' });
});

it('keeps a fifty-slide numbered outline in order and locks its titles', async () => {
  const lines = Array.from({ length: 50 }, (_, i) => (i + 1) + '. Lesson ' + (i + 1) + ' | ' + (i === 0 ? 'cover' : i === 49 ? 'closing' : 'cards') + ' | Distinct teaching objective ' + (i + 1));
  const r = await call('deck/plan', { topic: 'Fifty lessons', content: lines.join('\n'), slides: 50, language: 'English', style: 'modern', imagery: 'photos', notes: true, audience: 'students', premium: false, sources: [] });
  expect(r.status).toBe(200);
  const data = await r.json() as { slides: { title: string; lockedTitle: boolean }[] };
  expect(data.slides.map(s => s.title)).toEqual(lines.map((_, i) => 'Lesson ' + (i + 1)));
  expect(data.slides.every(s => s.lockedTitle)).toBe(true);
});

it('requires full cuff coverage and a real landmarks diagram instead of accepting generic anatomy', async () => {
  const { visualPlan } = await import('../src/v6/visualPlan');
  const slide = { title: 'Rotator Cuff Muscles', keyMessage: 'See all four muscles', content: '', layout: 'image_points', custom: false };
  expect(visualPlan(slide)).toMatchObject({ mode: 'image', required: true, allowGray: false });
  expect(visualPlan({ ...slide, title: 'Shoulder Landmarks' })).toMatchObject({ required: true, allowGray: false });
  const { planetPortrait } = await import('../src/v6/curatedVisuals');
  expect(planetPortrait('Neptune: Planet Portrait')?.full).toContain('neptune.jpg');
  expect(planetPortrait('Comparing Jupiter and Saturn')).toBeUndefined();
});

it('keeps only valid unique visual assignments and leaves the cover and close intact', async () => {
  const resp = await call('deck/visual-plan', {
    slides: ['Cover', 'Brain overview', 'Brainstem', 'Summary'],
    images: ['Cover', 'Brain overview', 'Brain overview', 'Summary', 'Missing'],
  });
  expect(resp.status).toBe(200);
  expect(await resp.json()).toEqual({ images: [{ image: 1, slide: 2 }], designs: [] });
});

it('locates supported assignment evidence and downgrades invented matches', async () => {
  const { groundAssignmentChecks } = await import('../server/v6');
  const result = groundAssignmentChecks([
    { requirement: 'Introduction', status: 'met', evidence: 'This report introduces the topic.', suggestion: '' },
    { requirement: 'References', status: 'met', evidence: 'An invented source', suggestion: '' },
    { requirement: 'Results', status: 'missing', evidence: '', suggestion: '' },
  ], '[Page 3]\nThis report introduces the topic.', true);
  expect(result.map(item => [item.status, item.location])).toEqual([['met', 'صفحة 3'], ['uncertain', ''], ['uncertain', '']]);
});

it('writes an approved edit for an empty section from a saved draft', async () => {
  const source = mockSources(2);
  const title = 'Strengths and Limitations of the Protocol';
  const request = {
    options: ro, title: 'Hand burn', outline: ['Introduction', title],
    section: { heading: title, focus: 'Critique existing evidence', words: 200 },
    index: 1, sourceIds: source.map(item => item.id), sources: source,
    instruction: 'Compare and contrast the existing rehabilitation protocols.',
    editRequest: 'اوكي نفذ', editMaterials: [],
  };
  for (const previous of [null, {}]) {
    const response = await call('research/section', { ...request, previous });
    expect(response.status).toBe(200);
    expect((await response.json()).section.id).toBe('s2');
  }
});
