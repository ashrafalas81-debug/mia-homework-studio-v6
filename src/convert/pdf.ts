import type { PDFDocumentProxy } from 'pdfjs-dist';
import { conversionLimits } from './options';

export type ReadPdf = { document: PDFDocumentProxy; close: () => Promise<void> };
type Progress = (page: number) => void;

export async function openPdf(file: File, signal: AbortSignal, maxBytes: number = conversionLimits.pdf.bytes) {
  if (!/\.pdf$/i.test(file.name) || !file.size || file.size > maxBytes) {
    throw new Error(`اختار ملف PDF بحجم لحد ${maxBytes / 1024**2} ميجا.`);
  }
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ data });
  const abort = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    return { document: await task.promise, close: () => task.destroy() } satisfies ReadPdf;
  } catch (error) {
    abort();
    signal.throwIfAborted();
    if ((error as Error).name === 'PasswordException') throw new Error('الملف محمي بكلمة سر. استخدم نسخة تقدر تفتحها مباشرة.');
    throw new Error('مقدرناش نفتح ملف الـPDF. اتأكد إنه سليم.');
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export async function pdfToWord(pdf: PDFDocumentProxy, pages: number[], signal: AbortSignal, progress: Progress) {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } = await import('docx');
  const empty: number[] = [];
  const children: InstanceType<typeof Paragraph>[] = [];
  let characters = 0;
  for (const number of pages) {
    signal.throwIfAborted();
    progress(number);
    const page = await pdf.getPage(number);
    let lines: string[] = [];
    try {
      const text = await page.getTextContent();
      let line = '', lastY: number | undefined;
      for (const item of text.items) {
        if (!('str' in item)) continue;
        const y = item.transform[5];
        if (line && lastY !== undefined && Math.abs(y - lastY) > Math.max(item.height * 0.65, 3)) {
          lines.push(line.trim());
          line = '';
        }
        line += (line && !/\s$/.test(line) && !/^\s/.test(item.str) ? ' ' : '') + item.str;
        lastY = y;
        if (item.hasEOL) { lines.push(line.trim()); line = ''; }
      }
      if (line.trim()) lines.push(line.trim());
      lines = lines.filter(Boolean);
    } finally {
      page.cleanup();
    }
    children.push(new Paragraph({ text: `صفحة ${number}`, heading: HeadingLevel.HEADING_1, bidirectional: true, alignment: AlignmentType.RIGHT, pageBreakBefore: children.length > 0 }));
    if (!lines.length) {
      empty.push(number);
      children.push(new Paragraph({ text: 'لا يوجد نص قابل للاستخراج في هذه الصفحة.', bidirectional: true, alignment: AlignmentType.RIGHT }));
      continue;
    }
    for (const line of lines) {
      characters += line.length;
      if (characters > 400_000 || children.length > 12_000) throw new Error('النص المستخرج كبير جدًا. اختار عدد صفحات أقل.');
      const rtl = /[\p{Script=Arabic}]/u.test(line);
      children.push(new Paragraph({
        children: [new TextRun({ text: line, font: 'Arial', size: 26, rightToLeft: rtl })],
        bidirectional: rtl, alignment: rtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
        spacing: { after: 65, line: 290 },
      }));
    }
  }
  signal.throwIfAborted();
  if (empty.length === pages.length) throw new Error('الصفحات المختارة مفيهاش نص قابل للتحديد. اختار Word بالشكل الأصلي أو استخدم «قراءة النص» للصفحات المصوّرة.');
  const blob = await Packer.toBlob(new Document({ sections: [{ children }] }));
  return { blob, empty };
}

export async function pdfToDeck(pdf: PDFDocumentProxy, pages: number[], title: string, signal: AbortSignal, progress: Progress) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const deck = new PptxGenJS();
  deck.layout = 'LAYOUT_WIDE';
  deck.title = title;
  const width = 13.333333;
  const height = 7.5;
  for (const number of pages) {
    signal.throwIfAborted();
    progress(number);
    const page = await pdf.getPage(number);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(1600 / base.width, 1200 / base.height, 3) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('المتصفح مقدرش يجهّز الصفحة كصورة.');
    const task = page.render({ canvas, canvasContext: context, viewport, background: 'white' });
    const abort = () => task.cancel();
    signal.addEventListener('abort', abort, { once: true });
    try {
      await task.promise;
      signal.throwIfAborted();
      const factor = Math.min(width / canvas.width, height / canvas.height);
      const w = canvas.width * factor, h = canvas.height * factor;
      const slide = deck.addSlide();
      slide.background = { color: 'FFFFFF' };
      slide.addImage({ data: canvas.toDataURL('image/jpeg', 0.93), x: (width - w) / 2, y: (height - h) / 2, w, h, altText: `PDF page ${number}` });
    } finally {
      signal.removeEventListener('abort', abort);
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  }
  signal.throwIfAborted();
  return await deck.write({ outputType: 'blob', compression: true }) as Blob;
}
