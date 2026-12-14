import { filename } from '../files';
import { conversionLimits, makeTextBlocks, selectedPages, validateContent } from './options';

export const formats = {
  png:['صور PNG','كل صفحة كصورة عالية الدقة.'],
  jpg:['صور JPG','صور أصغر للمشاركة.'],
  pdf: ['PDF منسّق', 'مستند بتنسيق موحّد.'],
  'pdf-original': ['PDF بشكل العرض', 'بيحافظ على ترتيب الشرائح. الخطوط غير المتاحة ممكن تتبدل.'],
  'word-text': ['Word قابل للتعديل', 'بيستخرج النص المتاح. راجع الصور والجداول. للحفاظ على الشكل اختار Word بالشكل الأصلي.'],
  'word-image': ['Word بالشكل الأصلي', 'كل صفحة أو شريحة كصورة.'],
  pptx: ['PowerPoint', 'كل صفحة كصورة على شريحة.'],
} as const;
export type Format = keyof typeof formats;
export const outputs: Record<string, readonly Format[]> = {
  txt: ['pdf','word-text','pptx'], md: ['pdf','word-text','pptx'],
  docx: ['pdf','pptx','png','jpg'], pdf: ['pptx', 'word-image', 'word-text','png','jpg'],
  pptx: ['pdf-original', 'word-image', 'word-text','png','jpg'],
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
    if(format==='word-text'){
      const {openOffice}=await import('../edit/office');
      const {units}=await openOffice(file,'pptx',signal);
      const empty=units.flatMap((u,i)=>u.join('').trim()?[]:[i+1]);
      if(empty.length===units.length) throw Error('العرض صور بدون نص قابل للتحديد. اختار Word بالشكل الأصلي.');
      const {Document,HeadingLevel,Paragraph,Packer}=await import('docx');
      const children=units.flatMap((lines,i)=>[
        new Paragraph({text:'Slide '+(i+1),heading:HeadingLevel.HEADING_1,pageBreakBefore:i>0}),
        ...lines.map(text=>new Paragraph({text,bidirectional:/\p{Script=Arabic}/u.test(text)}))
      ]);
      const blob=await Packer.toBlob(new Document({sections:[{children}]}));
      return {blob,name:name+'.docx',detail:empty.length?'شرائح بدون نص قابل للاستخراج: '+empty.join('، '):units.length+' شريحة'};
    }
    const { renderPowerPoint, slidesToWord } = await import('./powerpoint');
    const { blob, pdf, count, approximate } = await renderPowerPoint(file, signal);
    const note=approximate?' · تحويل محلي تقريبي، راجع الخطوط والتنسيق والصور قبل التسليم.':'';
    try {
      if (format === 'pdf-original') return { blob, name: name + '.pdf', detail: count + ' صفحة'+note };
      if(format==='png'||format==='jpg'){
        const pages=selectedPages(first,last??count,count,100);
        const result=await (await import('./generate')).pageImages(pdf.document,pages,format,name,signal,report);
        return {...result,detail:result.detail+note};
      }
      const word = await slidesToWord(pdf.document, signal, report);
      return { blob: word, name: name + '.docx', detail: count + ' شريحة من الأصل'+note };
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
      if(format==='png'||format==='jpg')return await (await import('./generate')).pageImages(pdf.document,pages,format,out,signal,report);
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
    if(format!=='pdf')return convert({file:new File([blob],name+'.pdf',{type:'application/pdf'}),text:'',format,first,last,palette,signal,progress});
    return { blob, name: name + '.pdf', detail: 'PDF منسّق' };
  }
  const blocks = file
    ? (await (await import('./premium')).readPremiumFile(file))
    : { blocks: makeTextBlocks(text), notes: [] };
  validateContent(blocks.blocks);
  if(format==='pptx')return (await import('./generate')).textSlides(blocks.blocks,name,signal);
  if (format === 'pdf') {
    const { buildPremium } = await import('./premium');
    const result = await buildPremium(title, blocks.blocks, palette, 16, signal, progress);
    return { blob: result.blob, name: name + '.pdf', detail: [result.pages + ' صفحة', ...blocks.notes].join(' · ') };
  }
  const { Document, HeadingLevel, Packer, Paragraph } = await import('docx');
  const children = blocks.blocks.map(block => new Paragraph({
    text: block.text, bidirectional: /[\u0600-\u06ff]/.test(block.text), spacing: { after: 140 },
    ...(block.kind === 'heading' ? { heading: HeadingLevel.HEADING_1 } : {}),
    ...(block.kind === 'list' ? { bullet: { level: 0 } } : {}),
  }));
  return { blob: await Packer.toBlob(new Document({ title, sections: [{ children }] })), name: name + '.docx', detail: 'نص قابل للتعديل' };
}
