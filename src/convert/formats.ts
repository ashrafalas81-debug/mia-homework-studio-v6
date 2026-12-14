import {bundle} from './volumes';
import { filename } from '../files';
import { pasteRanges, conversionLimits, makeTextBlocks, selectedPages, validateContent } from './options';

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
    const { renderPowerPoint } = await import('./powerpoint');
    const { blob, pdf, count, approximate } = await renderPowerPoint(file, signal);
    const note=approximate?' · تحويل محلي تقريبي، راجع الخطوط والتنسيق والصور قبل التسليم.':'';
    try {
      if (format === 'pdf-original') return { blob, name: name + '.pdf', detail: count + ' صفحة'+note };
      const pages=selectedPages(first,last??count,count,300);
      const output=await convertPages(pdf.document,pages,format,name);
      return {...output,detail:output.detail+note};
    } finally {
      await pdf.close();
    }
  }
  async function convertPages(doc:import('pdfjs-dist').PDFDocumentProxy,pages:number[],kind:Format,base:string){
    const size=kind==='png'||kind==='jpg'?30:conversionLimits.pdf.batch;
    const parts:Output[]=[];
    let bytes=0;
    for(let i=0;i<pages.length;i+=size){
      signal.throwIfAborted();
      const range=pages.slice(i,i+size);
      const label=range[0]+'-'+range.at(-1);
      const out=pages.length===doc.numPages&&pages.length<=size?base:base+'-'+label;
      const tick=(n:number)=>progress('الصفحة '+n+' · '+(n-pages[0]+1)+' من '+pages.length);
      let part:Output;
      if(kind==='png'||kind==='jpg'){
        part=await (await import('./generate')).pageImages(doc,range,kind,out,signal,tick);
      }else if(kind==='pptx'){
        const {pdfToDeck}=await import('./pdf');
        part={blob:await pdfToDeck(doc,range,title,signal,tick),name:out+'.pptx',detail:range.length+' شريحة'};
      }else if(kind==='word-image'){
        const {slidesToWord}=await import('./powerpoint');
        part={blob:await slidesToWord(doc,signal,tick,range),name:out+'.docx',detail:range.length+' صفحة'};
      }else{
        const {pdfToWord}=await import('./pdf');
        const word=await pdfToWord(doc,range,signal,tick);
        part={blob:word.blob,name:out+'.docx',detail:word.empty.length?'صفحات بدون نص قابل للاستخراج '+word.empty.join('، '):range.length+' صفحة من الأصل'};
      }
      bytes+=part.blob.size;
      if(bytes>160*1024*1024)throw Error('الناتج تجاوز 160 ميجا. اختار نطاق أصغر بدءًا من صفحة '+pages[0]+'.');
      parts.push(part);
    }
    const output=await bundle(parts,base,signal);
    return parts.length===1?output:{...output,detail:pages.length+' صفحة · '+output.detail};
  }
  if (file && /\.pdf$/i.test(file.name)) {
    const { openPdf } = await import('./pdf');
    const pdf = await openPdf(file, signal);
    try {
      const total=pdf.document.numPages;
      if((last??total)-first+1>conversionLimits.pdf.maxPages)throw Error('الملف '+total+' صفحة. اختار من '+first+' إلى '+(first+499)+' ثم كمّل من '+(first+500)+' من إعدادات التحويل.');
      const pages=selectedPages(first,last??total,total,conversionLimits.pdf.maxPages);
      return await convertPages(pdf.document,pages,format,name);
    } finally {await pdf.close()}
  }
  if (file && /\.docx$/i.test(file.name)) {
    const { premium } = await import('../../file-studio/premium');
    const theme = { university: 'academic', clinical: 'modern', simple: 'clinical' } as const;
    const parts:Output[]=[];
    const emit=async(blob:Blob)=>{
      const base=name+(parts.length?'-'+(parts.length+1):'');
      if(format==='pdf')parts.push({blob,name:base+'.pdf',detail:'PDF منسّق'});
      else parts.push(await convert({file:new File([blob],base+'.pdf',{type:'application/pdf'}),text:'',format,first:1,palette,signal,progress}));
    };
    const final=await premium(file,'',title,theme[palette],'',progress,undefined,undefined,signal,emit);
    await emit(final);
    return bundle(parts,name,signal);
  }
  const blocks = file
    ? (await (await import('./premium')).readPremiumFile(file))
    : { blocks: makeTextBlocks(text), notes: [] };
  validateContent(blocks.blocks);
  if(format==='pptx')return (await import('./generate')).textSlides(blocks.blocks,name,signal,progress);
  if (format === 'pdf') {
    const { buildPremium } = await import('./premium');
    const result = await buildPremium(title, blocks.blocks, palette, 16, signal, progress);
    const output=await bundle(result.parts.map((blob,i)=>({blob,name:name+'.pdf',detail:'صفحات '+(1+i*conversionLimits.premium.pages)+'–'+Math.min(result.pages,(i+1)*conversionLimits.premium.pages)})),name,signal);
    return {...output,detail:[result.pages+' صفحة',...(result.parts.length>1?[output.detail]:[]),...blocks.notes].join(' · ')};
  }
  const { Document, HeadingLevel, Packer, Paragraph } = await import('docx');
  const paragraphs=blocks.blocks.flatMap(block=>{
    if(block.text.length<=16000)return [block];
    return pasteRanges(block.text,3000,16000).map(({start,end},index)=>({
      kind:index?'body' as const:block.kind,text:block.text.slice(start,end).trim()
    }));
  });
  const children = paragraphs.map(block => new Paragraph({
    text: block.text, bidirectional: /[\u0600-\u06ff]/.test(block.text), spacing: { after: 140 },
    ...(block.kind === 'heading' ? { heading: HeadingLevel.HEADING_1 } : {}),
    ...(block.kind === 'list' ? { bullet: { level: 0 } } : {}),
  }));
  return { blob: await Packer.toBlob(new Document({ title, sections: [{ children }] })), name: name + '.docx', detail: 'نص قابل للتعديل' };
}
