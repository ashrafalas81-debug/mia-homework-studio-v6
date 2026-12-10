import { HOMEWORK_LIMITS } from '../../shared/v6Limits';
/**
 * Reads files students upload. Digital PDFs, Word, PowerPoint and text are read
 * locally (fast). Images, screenshots and scanned PDF pages are read by the vision
 * model on the server instead of on-device OCR, which was slow and could hang on
 * phones while downloading language data.
 */
import { extract } from '../files';
import { api } from '../store';

export type ReadResult = { name: string; text: string; image?: string; warnings: string[] };

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, parent: AbortSignal, ms: number, message: string) {
  parent.throwIfAborted();
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  let timer: ReturnType<typeof setTimeout>;
  const abort = () => controller.abort(parent.reason);
  parent.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([
      run(signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(message);
          reject(error);
          controller.abort(error);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
    parent.removeEventListener('abort', abort);
  }
}

/** Downscales an image or canvas to a JPEG data URL small enough for the vision model. */
export async function toJpeg(src: Blob | HTMLCanvasElement, max = 1600, quality = 0.82): Promise<string> {
  let w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  if (src instanceof HTMLCanvasElement) { w = src.width; h = src.height; draw = (c, a, b) => c.drawImage(src, 0, 0, a, b); }
  else { const bmp = await createImageBitmap(src); w = bmp.width; h = bmp.height; draw = (c, a, b) => { c.drawImage(bmp, 0, 0, a, b); bmp.close(); }; }
  const k = Math.min(1, max / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  draw(ctx, canvas.width, canvas.height);
  let q = quality, url = canvas.toDataURL('image/jpeg', q);
  while (url.length > 1_800_000 && q > 0.4) { q -= 0.12; url = canvas.toDataURL('image/jpeg', q); }
  canvas.width = canvas.height = 0;
  return url;
}

async function vision(image: string, name: string, signal: AbortSignal) {
  const r = await withTimeout(
    active => api('vision', { image, name: name.slice(0, 240) }, active),
    signal, 90000, 'قراءة الصورة أخدت وقت طويل. جرّب صورة أوضح أو أصغر.'
  );
  const d = r.data || r;
  return [d.text, d.description].filter(Boolean).join('\n\n').trim();
}

async function scannedPdfPages(file: File, report: (s: string) => void, signal: AbortSignal) {
  const m = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  m.GlobalWorkerOptions.workerSrc = worker;
  const task = m.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise;
    const n = Math.min(pdf.numPages, HOMEWORK_LIMITS.scannedPages);
    const out: string[] = [];
    for (let i = 1; i <= n; i++) {
      signal.throwIfAborted();
      report(`بقرا الصفحة ${i} من ${n} بالذكاء الاصطناعي…`);
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(1.4, 1600 / Math.max(base.width, base.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      try {
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport, canvas } as any).promise;
        signal.throwIfAborted();
        out.push(`[Page ${i}]\n` + await vision(await toJpeg(canvas), `${file.name} p${i}`, signal));
      } finally {
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
    }
    return { text: out.join('\n\n'), more: pdf.numPages > n ? pdf.numPages : 0 };
  } finally {
    await task.destroy();
  }
}

export async function readFile(file: File, report: (s: string) => void, signal = new AbortController().signal): Promise<ReadResult> {
  signal.throwIfAborted();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!file.size || file.size > 25 * 1024 * 1024) throw new Error('الملف لازم يكون أقل من 25 ميجا.');
  if (['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(ext) || file.type.startsWith('image/')) {
    report('بجهز الصورة…');
    const image = await toJpeg(file);
    report('بقرا الصورة بالذكاء الاصطناعي…');
    const text = await vision(image, file.name, signal);
    if (!text) throw new Error('الصورة مفيهاش نص مقروء. جرّب صورة أوضح.');
    return { name: file.name, text, image, warnings: [] };
  }
  report('بقرا الملف…');
  const a = await withTimeout(
    active => extract(file, 'instructions', false, report, active, HOMEWORK_LIMITS.pdfPages).catch(e => {
      if (ext === 'pdf' && /No usable text was extracted/i.test(String(e?.message))) return null;
      throw e;
    }),
    signal, 60000, 'قراءة الملف أخدت وقت طويل.'
  );
  if (!a) {
    const s = await scannedPdfPages(file, report, signal);
    if (!s.text.replace(/\[Page \d+\]/g, '').trim()) throw new Error('مقدرناش نقرا نص من الملف المتصوّر.');
    const warnings = s.more ? [`اتقرت أول ${HOMEWORK_LIMITS.scannedPages} صفحات من ${s.more}. باقي الصفحات خارج القراءة.`] : [];
    return { name: file.name, text: s.text, warnings };
  }
  const pages = a.warnings.flatMap(w => w.match(/^Page (\d+) has little native text/)?.[1] || []);
  const slides = a.warnings.flatMap(w => w.match(/^Slide (\d+) has no readable text/)?.[1] || []);
  const warnings = a.warnings.filter(w => !/^(Page \d+ has little native text|Slide \d+ has no readable text)/.test(w));
  if (pages.length) warnings.push(`في الصفحات دي نص قليل أو صور سكانر ممكن تكون ناقصة: ${pages.join('، ')}.`);
  if (slides.length) warnings.push(`الشرائح دي مفيهاش نص قابل للقراءة: ${slides.join('، ')}.`);
  return { name: file.name, text: a.text, warnings };
}
