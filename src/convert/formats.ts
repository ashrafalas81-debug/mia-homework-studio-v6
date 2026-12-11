import { filename } from '../files';
import { conversionLimits, makeTextBlocks, selectedPages, validateContent } from './options';

export const formats = {
  pdf: ['PDF منسّق', 'مستند بتنسيق موحّد.'],
  'pdf-original': ['PDF بشكل العرض', 'بيحافظ على ترتيب الشرائح. الخطوط غير المتاحة ممكن تتبدل.'],
  'word-text': ['Word قابل للتعديل', 'بيستخرج النص المتاح. الصور والجداول ممكن تحتاج مراجعة.'],
  'word-image': ['Word بالشكل الأصلي', 'كل صفحة أو شريحة كصورة.'],
  pptx: ['PowerPoint', 'كل صفحة كصورة على شريحة.'],
} as const;
export type Format = keyof typeof formats;
export const outputs: Record<string, readonly Format[]> = {
  txt: ['pdf', 'word-text'], md: ['pdf', 'word-text'],
  docx: ['pdf'], pdf: ['pptx', 'word-image', 'word-text'],
  pptx: ['pdf-original', 'word-image', 'word-text'],
};

export type Output = { blob: Blob; name: string; detail: string };

export async function convert({ file, text, format, first, last, palette, signal, progress }: {
  file: File | null; text: string; format: Format; first: number; last?: number;
  palette: 'university' | 'clinical' | 'simple'; signal: AbortSignal; progress: (s: string) => void;
}): Promise<Output> {
  const title = file?.name.replace(/\.[^.]+$/, '') || 'مستند دراسي';
  const name = filename(title);
  const report = (n: number) => progress('بجهّز الصفحة ' + n + '…');
  if (file && /\.pptx$/i.test(file.name)) {
    const { renderPowerPoint, slidesToWord } = await import('./powerpoint');
    const { blob, pdf, count } = await renderPowerPoint(file, signal);
    try {
      if (format === 'pdf-original') return { blob, name: name + '.pdf', detail: count + ' صفحة' };
      const pages = Array.from({ length: count }, (_, i) => i + 1);
      const word = format === 'word-image'
        ? await slidesToWord(pdf.document, signal, report)
        : (await (await import('./pdf')).pdfToWord(pdf.document, pages, signal, report)).blob;
      return { blob: word, name: name + '.docx', detail: count + ' شريحة من الأصل' };
    } finally {
      await pdf.close();
    }
  }
  if (file && /\.pdf$/i.test(file.name)) {
    const { openPdf, pdfToWord, pdfToDeck } = await import('./pdf');
    const pdf = await openPdf(file, signal);
    try {
      const limit = format === 'pptx' ? (last === undefined && first === 1 ? conversionLimits.pdf.fullDeckPages : conversionLimits.pdf.deckPages) : conversionLimits.pdf.wordPages;
      const pages = selectedPages(first, last ?? pdf.document.numPages, pdf.document.numPages, limit);
      const out = name + (pages.length === pdf.document.numPages ? '' : '-' + first + '-' + pages.at(-1));
      if (format === 'pptx') return { blob: await pdfToDeck(pdf.document, pages, title, signal, report), name: out + '.pptx', detail: pages.length + ' شريحة' };
      if (format === 'word-image') {
        const { slidesToWord } = await import('./powerpoint');
        return { blob: await slidesToWord(pdf.document, signal, report, pages), name: out + '.docx', detail: pages.length + ' صفحة' };
      }
      const word = await pdfToWord(pdf.document, pages, signal, report);
      return { blob: word.blob, name: out + '.docx', detail: word.empty.length ? 'صفحات بدون نص قابل للاستخراج: ' + word.empty.join('، ') : pages.length + ' صفحة من الأصل' };
    } finally {
      await pdf.close();
    }
  }
  if (file && /\.docx$/i.test(file.name)) {
    const { premium } = await import('../../file-studio/premium');
    const theme = { university: 'academic', clinical: 'modern', simple: 'clinical' } as const;
    const blob = await premium(file, '', title, theme[palette], '', progress, undefined, undefined, signal);
    return { blob, name: name + '.pdf', detail: 'PDF منسّق' };
  }
  const blocks = file
    ? (await (await import('./premium')).readPremiumFile(file))
    : { blocks: makeTextBlocks(text), notes: [] };
  if (format === 'pdf') {
    const { buildPremium } = await import('./premium');
    const result = await buildPremium(title, blocks.blocks, palette, 16, signal, progress);
    return { blob: result.blob, name: name + '.pdf', detail: [result.pages + ' صفحة', ...blocks.notes].join(' · ') };
  }
  validateContent(blocks.blocks);
  const { Document, HeadingLevel, Packer, Paragraph } = await import('docx');
  const children = blocks.blocks.map(block => new Paragraph({
    text: block.text, bidirectional: /[\u0600-\u06ff]/.test(block.text), spacing: { after: 140 },
    ...(block.kind === 'heading' ? { heading: HeadingLevel.HEADING_1 } : {}),
    ...(block.kind === 'list' ? { bullet: { level: 0 } } : {}),
  }));
  return { blob: await Packer.toBlob(new Document({ title, sections: [{ children }] })), name: name + '.docx', detail: 'نص قابل للتعديل' };
}
