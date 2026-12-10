import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { Conversion } from '../routes';
import { download, filename } from '../files';
import { conversions, conversionLimits, makeTextBlocks, palettes, selectedPages, type Palette } from './options';
import type { PremiumSource } from './premium';
import type { ReadPdf } from './pdf';

function Link({ href, go, children, className }: { href: string; go: (path: string) => void; children: React.ReactNode; className?: string }) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }
  return <a href={href} className={className} onClick={follow}>{children}</a>;
}

export default function ConvertPage({ tool, go, generate }: { tool?: Conversion; generate: boolean; go: (path: string) => void }) {
  if (generate) return (
    <main className="convert-page" id="main-content">
      <nav className="convert-nav"><Link href="/" go={go}>الرئيسية</Link></nav>
      <header className="convert-heading"><h1>إنشاء PDF أو Word</h1></header>
      <div className="convert-list">
        <a className="convert-option" href="/file-conversion.html#premium"><strong>إنشاء PDF Premium</strong><span>نسّق النص أو ملف Word بتصميم ملوّن وغلاف.</span></a>
        <a className="convert-option" href="/file-conversion.html#generate-word"><strong>إنشاء Word</strong><span>حوّل نصك إلى مستند DOCX قابل للتعديل.</span></a>
      </div>
    </main>
  );
  const meta = conversions.find(option => option.id === tool);
  return (
    <main className="convert-page" id="main-content">
      <nav className="convert-nav" aria-label="مسار الصفحة">
        <Link href="/" go={go}>الرئيسية</Link>
        {meta && <Link href="/convert" go={go}>كل التحويلات</Link>}
      </nav>
      <header className="convert-heading">
        <h1>{meta?.title ?? 'التحويل والإنشاء'}</h1>
        <p>{meta?.description ?? 'اختار إنشاء مستند أو تحويل ملف جاهز.'}</p>
      </header>
      {!meta && <section className="convert-list" aria-label="إنشاء ملفات">
        <h2>إنشاء ملف</h2>
        <Link href="/generate" go={go} className="convert-option"><strong>إنشاء PDF أو Word</strong><span>ابدأ بنص أو ملف Word.</span></Link>
        <h2>تحويل ملف موجود</h2>
      </section>}
      {!meta && <a className="convert-option" href="/file-conversion.html#pdf"><strong>Word إلى PDF بنفس التنسيق</strong><span>احتفظ بالصور والجداول وراجع الصفحات قبل الطباعة</span></a>}
      {!meta && <div className="convert-list">
        {conversions.filter(option => option.id !== 'premium-pdf').map(option => <Link key={option.id} className="convert-option" href={'/convert/' + option.id} go={go}>
          <span dir="ltr" className="convert-format">{option.badge}</span>
          <strong>{option.title}</strong><span>{option.description}</span>
        </Link>)}
      </div>}
      {meta && meta.id !== 'powerpoint-to-file' && meta.id !== 'pdf-to-powerpoint' && <a className="convert-option" href={'/file-conversion.html#' + ({'premium-pdf':'premium','pdf-to-word':'word','pdf-to-powerpoint':'slides'}[meta.id])}>افتح {meta.title}</a>}
      {meta?.id === 'powerpoint-to-file' && <PowerPointConvert />}
      {meta?.id === 'pdf-to-powerpoint' && <PdfConvert tool="pdf-to-powerpoint" />}
      {meta?.id === 'pdf-to-word' && <details><summary>استخراج النص فقط للتعديل في Word</summary><PdfConvert tool="pdf-to-word" /></details>}
    </main>
  );
}

type Job = { error: string; progress: string; result: string };
const idle: Job = { error: '', progress: '', result: '' };
function useJob() {
  const current = useRef<AbortController | null>(null);
  const [job, setJob] = useState(idle);
  useEffect(() => () => current.current?.abort(), []);
  async function run(start: string, action: (signal: AbortSignal, progress: (message: string) => void) => Promise<string>) {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setJob({ ...idle, progress: start });
    try {
      const result = await action(controller.signal, progress => {
        if (!controller.signal.aborted) setJob({ ...idle, progress });
      });
      controller.signal.throwIfAborted();
      setJob({ ...idle, result });
    } catch (error) {
      setJob(controller.signal.aborted
        ? { ...idle, result: 'تم الإلغاء.' }
        : { ...idle, error: (error as Error).message || 'التحويل مقدرش يكمل. جرّب نطاق أصغر.' });
    } finally {
      current.current = null;
    }
  }
  return { job, run, cancel: () => current.current?.abort(), reset: () => setJob(idle) };
}

function JobStatus({ job, cancel }: { job: Job; cancel: () => void }) {
  return <>
    {job.error && <p className="convert-error" role="alert">{job.error}</p>}
    {job.result && <p className="convert-result" role="status">{job.result}</p>}
    {job.progress && <div className="convert-progress"><span role="status">{job.progress}</span><button type="button" className="back" onClick={cancel}>إلغاء</button></div>}
  </>;
}

function Premium() {
  const [mode, setMode] = useState<'text' | 'file'>('text');
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [palette, setPalette] = useState<Palette>('university');
  const [size, setSize] = useState<14 | 16>(16);
  const [source, setSource] = useState<PremiumSource | null>(null);
  const [name, setName] = useState('');
  const { job, run, cancel, reset } = useJob();
  const busy = !!job.progress;
  const textTooLong = mode === 'text' && text.length > conversionLimits.premium.characters;
  const textBlocks = useMemo(() => text.length > conversionLimits.premium.characters ? [] : makeTextBlocks(text), [text]);
  const blocks = mode === 'text' ? textBlocks : source?.blocks || [];
  const documentTitle = title.trim() || (mode === 'file' ? name.replace(/\.[^.]+$/, '').slice(0, 120) : '') || 'مستند دراسي';
  return <div className="convert-grid">
    <form className="convert-panel" onSubmit={event => {
      event.preventDefault();
      void run('بجهّز الخطوط…', async (signal, progress) => {
        const { buildPremium } = await import('./premium');
        const result = await buildPremium(documentTitle, blocks, palette, size, signal, progress);
        signal.throwIfAborted();
        download(result.blob, filename(documentTitle) + '-premium.pdf');
        return `اتجهّز الـPDF · ${result.pages} صفحة`;
      });
    }}>
      <fieldset disabled={busy}>
        <legend>المحتوى</legend>
        <div className="convert-switch" aria-label="مصدر النص">
          <button type="button" aria-pressed={mode === 'text'} onClick={() => { setMode('text'); reset(); }}>الصق نص</button>
          <button type="button" aria-pressed={mode === 'file'} onClick={() => { setMode('file'); reset(); }}>ارفع ملف</button>
        </div>
        {mode === 'text'
          ? <label>النص<textarea rows={7} dir="auto" value={text} placeholder="اكتب أو الصق النص. ابدأ السطر بـ # لو عايزه عنوان." onChange={e => setText(e.target.value)} /></label>
          : <label>ملف Word أو نص<input type="file" accept=".docx,.txt,.md" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            setSource(null); setName('');
            void run('بقرا الملف…', async signal => {
              const { readPremiumFile } = await import('./premium');
              const input = await readPremiumFile(file);
              signal.throwIfAborted();
              setSource(input); setName(file.name);
              return '';
            });
          }} />{name && <small dir="auto">{name}</small>}<small>حتى 15 ميجا. الحد النهائي 40 صفحة.</small></label>}
        <label>عنوان المستند<input dir="auto" maxLength={120} value={title} placeholder={documentTitle} onChange={e => setTitle(e.target.value)} /></label>
        <div className="convert-fields">
          <label>القالب<select value={palette} onChange={e => setPalette(e.target.value as Palette)}>{Object.entries(palettes).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select></label>
          <label>الخط<select value={size} onChange={e => setSize(e.target.value === '14' ? 14 : 16)}><option value={16}>16 نقطة</option><option value={14}>14 نقطة</option></select></label>
        </div>
      </fieldset>
      {textTooLong && <p className="convert-error" role="alert">النص أطول من 90 ألف حرف. اختار الجزء اللي محتاجه عشان تكمل.</p>}
      {mode === 'file' && source?.notes.map(note => <p key={note} className="convert-note">{note}</p>)}
      <JobStatus job={job} cancel={cancel} />
      <button className="primary" type="submit" disabled={busy || !blocks.length}>نزّل PDF</button>
    </form>
    <section className="convert-panel convert-preview" aria-label="معاينة التنسيق">
      <h2>معاينة التنسيق</h2>
      <div className="convert-paper" style={{ borderColor: palettes[palette].accent, backgroundColor: palettes[palette].tint, fontSize: size }}>
        <h3 dir="auto" style={{ color: palettes[palette].accent }}>{documentTitle}</h3>
        {blocks.slice(0, 6).map((block, i) => block.kind === 'heading'
          ? <h4 dir="auto" key={i}>{block.text.slice(0, 180)}</h4>
          : <p dir="auto" key={i}>{block.kind === 'list' ? '• ' : ''}{block.text.slice(0, 280)}{block.text.length > 280 ? '…' : ''}</p>)}
        {!blocks.length && <p>أضف المحتوى عشان تشوف شكله هنا.</p>}
      </div>
    </section>
  </div>;
}

function PdfConvert({ tool }: { tool: Exclude<Conversion, 'premium-pdf'> }) {
  const word = tool === 'pdf-to-word';
  const [whole, setWhole] = useState(true);
  const limit = word ? conversionLimits.pdf.wordPages : whole ? conversionLimits.pdf.fullDeckPages : conversionLimits.pdf.deckPages;
  const pdfRef = useRef<ReadPdf | null>(null);
  const [file, setFile] = useState<{ name: string; pages: number } | null>(null);
  const [first, setFirst] = useState('1');
  const [last, setLast] = useState('');
  const { job, run, cancel } = useJob();
  const busy = !!job.progress;
  useEffect(() => () => { void pdfRef.current?.close().catch(() => {}); }, []);
  const from = !word && whole ? 1 : Number(first);
  const to = !word && whole ? file?.pages || 0 : Number(last);
  const length = to - from + 1;
  const valid = !!file && Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= file.pages && length > 0 && length <= limit;
  return <form className="convert-panel" onSubmit={event => {
    event.preventDefault();
    const pdf = pdfRef.current;
    if (!file || !pdf || !valid) return;
    void run('بجهز التحويل…', async (signal, progress) => {
      const pages = selectedPages(from, to, file.pages, limit);
      const { pdfToWord, pdfToDeck } = await import('./pdf');
      const report = (number: number) => progress(`بجهز الصفحة ${number} · ${number - pages[0] + 1} من ${pages.length}`);
      const title = file.name.replace(/\.pdf$/i, '');
      const name = filename(title) + (pages.length === pdf.document.numPages ? '' : '-' + pages[0] + '-' + pages[pages.length - 1]);
      if (word) {
        const result = await pdfToWord(pdf.document, pages, signal, report);
        signal.throwIfAborted();
        download(result.blob, name + '.docx');
        return result.empty.length ? `ملف Word جاهز. الصفحات ${result.empty.join('، ')} مفيهاش نص قابل للاستخراج، واتعلّمت جوّه الملف.` : `ملف Word جاهز · ${pages.length} صفحة من الأصل`;
      }
      const blob = await pdfToDeck(pdf.document, pages, title, signal, report);
      signal.throwIfAborted();
      download(blob, name + '.pptx');
      return `ملف PowerPoint جاهز · ${pages.length} شريحة`;
    });
  }}>
    <p className="convert-note">{word ? 'للـPDF اللي تقدر تحدد النص فيه. ترتيب الأعمدة والجداول ممكن يحتاج مراجعة في Word.' : 'كل صفحة بتبقى صورة على شريحة. النص جوّه الصورة.'}</p>
    <fieldset disabled={busy}>
      <label>ملف PDF<input type="file" accept=".pdf,application/pdf" onChange={event => {
        const input = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!input) return;
        setFile(null);
        void run('بفتح الملف وأحسب الصفحات…', async signal => {
          await pdfRef.current?.close().catch(() => {});
          pdfRef.current = null;
          const { openPdf } = await import('./pdf');
          const pdf = await openPdf(input, signal);
          if (signal.aborted) { await pdf.close(); signal.throwIfAborted(); }
          pdfRef.current = pdf;
          setFile({ name: input.name, pages: pdf.document.numPages });
          setFirst('1'); setLast(String(Math.min(pdf.document.numPages, word ? conversionLimits.pdf.wordPages : conversionLimits.pdf.deckPages)));
          return '';
        });
      }} /><small>حتى 20 ميجا · {limit} صفحة في المرة</small></label>
      {file && <>
        <p className="convert-file"><bdi>{file.name}</bdi> · {file.pages} صفحة</p>
        {!word && <div className="convert-switch" role="group" aria-label="الصفحات المطلوبة">
          <button type="button" aria-pressed={whole} onClick={() => setWhole(true)}>الملف الكامل</button>
          <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}>نطاق صفحات</button>
        </div>}
        {(word || !whole) && <div className="convert-fields">
          <label>من صفحة<input type="number" inputMode="numeric" min={1} max={file.pages} step={1} value={first} onChange={e => setFirst(e.target.value)} /></label>
          <label>لحد صفحة<input type="number" inputMode="numeric" min={1} max={file.pages} step={1} value={last} onChange={e => setLast(e.target.value)} /></label>
        </div>}
        <p className="convert-note">{valid ? `${length} صفحة محددة` : `اختار نطاق لحد ${limit} صفحة من أصل ${file.pages}.`}</p>
      </>}
    </fieldset>
    <JobStatus job={job} cancel={cancel} />
    <button className="primary" disabled={!valid || busy} type="submit">{word ? 'نزّل Word' : 'نزّل PowerPoint'}</button>
  </form>;
}

function PowerPointConvert() {
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<'pdf' | 'docx' | 'text'>('pdf');
  const { job, run, cancel, reset } = useJob();
  return <form className="convert-panel" onSubmit={e => {
    e.preventDefault();
    if (!file) return;
    void run('بنحوّل الشرائح…', async (signal, progress) => {
      const { renderPowerPoint, slidesToWord } = await import('./powerpoint');
      const { blob, pdf, count } = await renderPowerPoint(file, signal);
      try {
        const name = filename(file.name.replace(/\.pptx$/i, ''));
        if (format === 'pdf') {
          signal.throwIfAborted();
          download(blob, name + '.pdf');
          return `ملف PDF جاهز · ${count} صفحة`;
        }
        const report = (n: number) => progress(`بنجهّز الشريحة ${n} من ${count} في Word…`);
        const docx = format === 'docx'
          ? await slidesToWord(pdf.document, signal, report)
          : (await (await import('./pdf')).pdfToWord(pdf.document, Array.from({ length: count }, (_, i) => i + 1), signal, report)).blob;
        signal.throwIfAborted();
        download(docx, name + '.docx');
        return `ملف Word جاهز · ${count} شريحة من الأصل`;
      } finally {
        await pdf.close().catch(() => {});
      }
    });
  }}>
    <fieldset disabled={!!job.progress}>
      <label>ملف PowerPoint<input type="file" accept=".pptx" required onChange={e => { setFile(e.currentTarget.files?.[0] || null); reset(); }} />
        <small>حتى ١٠٠ شريحة للتحويل في ملف واحد. حجم الملف لحد ١٥ ميجا حسب إعدادات الاستضافة.</small>
      </label>
      <label>الصيغة المطلوبة<select value={format} onChange={e => setFormat(e.target.value as typeof format)}>
        <option value="pdf">PDF بنفس ترتيب الشرائح</option>
        <option value="docx">Word بنفس الشكل والصور</option>
        <option value="text">Word بنص قابل للتعديل</option>
      </select></label>
      <p className="convert-note">{format === 'text' ? 'يستخرج النص المتاح فقط. الشرائح اللي عبارة عن صور ممكن ميبقاش فيها نص لاستخراجه.' : format === 'docx' ? 'كل شريحة بتتحط كاملة كصورة في صفحة Word.' : 'التحويل بيتم على السيرفر. الخطوط غير المتاحة ممكن تظهر بخط بديل.'}</p>
    </fieldset>
    <JobStatus job={job} cancel={cancel} />
    <button className="primary" disabled={!file || !!job.progress}>حوّل ونزّل</button>
  </form>;
}
