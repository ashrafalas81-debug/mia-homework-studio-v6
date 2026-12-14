import { conversionLimits, makeTextBlocks, palettes, validateContent, type Palette, type TextBlock } from './options';

export type PremiumSource = { blocks: TextBlock[]; notes: string[] };

export async function readPremiumFile(file: File): Promise<PremiumSource> {
  if (!file.size || file.size > conversionLimits.premium.bytes) throw new Error('ارفع ملف بحجم لحد 50 ميجا.');
  if (/\.(txt|md)$/i.test(file.name)) {
    const blocks = makeTextBlocks(await file.text());
    validateContent(blocks);
    return { blocks, notes: [] };
  }
  if (!/\.docx$/i.test(file.name)) throw new Error('اختار ملف Word بصيغة DOCX، أو ملف نص TXT.');
  const { convertToHtml, images } = await import('mammoth');
  const parsed = await convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
    convertImage: images.imgElement(async () => ({ src: '' })),
  });
  const fragment = document.createElement('template');
  fragment.innerHTML = parsed.value;
  const content = fragment.content;
  const blocks: TextBlock[] = [];
  for (const element of content.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,tr')) {
    if (element.tagName === 'TR') {
      const cells = Array.from(element.children, cell => cell.textContent?.trim() ?? '');
      if (cells.some(Boolean)) blocks.push({ kind: 'body', text: cells.join(' | ') });
      continue;
    }
    if (element.closest('table') || (element.tagName !== 'LI' && element.closest('li'))) continue;
    if (element.tagName === 'LI') {
      const copy = element.cloneNode(true) as Element;
      copy.querySelectorAll('ul,ol').forEach(list => list.remove());
      const text = copy.textContent?.trim() ?? '';
      if (text) blocks.push({ kind: 'list', text });
      continue;
    }
    const copy = element.cloneNode(true) as Element;
    copy.querySelectorAll('br').forEach(mark => mark.replaceWith('\n'));
    const text = copy.textContent?.trim() ?? '';
    if (text) blocks.push({ kind: /^H[1-6]$/.test(element.tagName) ? 'heading' : 'body', text });
  }
  validateContent(blocks);
  const notes = [];
  if (content.querySelector('img')) notes.push('تنسيق Premium يستورد النص والعناوين. الصور غير مضمّنة.');
  if (content.querySelector('table')) notes.push('محتوى جداول Word هيظهر كسطور داخل الـPDF.');
  if (parsed.messages.length) notes.push('راجع المعاينة لو الملف فيه تنسيق خاص أو عناصر Word معقّدة.');
  return { blocks, notes };
}

function base64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

let fonts: Promise<string[]> | undefined;
function loadFonts() {
  if (!fonts) {
    fonts = Promise.all(['Academic.ttf', 'Academic-Bold.ttf'].map(async name => {
      const response = await fetch('/fonts/' + name);
      if (!response.ok) throw new Error('خط الـPDF مقدرش يتحمّل. جرّب تاني وانت متصل بالإنترنت.');
      return base64(await response.arrayBuffer());
    })).catch(error => { fonts = undefined; throw error; });
  }
  return fonts;
}

export async function buildPremium(title: string, blocks: TextBlock[], palette: Palette, size: 14 | 16, signal: AbortSignal, report: (text: string) => void) {
  validateContent(blocks);
  const [{ jsPDF }, fontData] = await Promise.all([import('jspdf'), loadFonts()]);
  signal.throwIfAborted();
  const style = palettes[palette];
  const create=()=>{
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true });
  ['normal', 'bold'].forEach((weight, i) => {
    const name = i ? 'Academic-Bold.ttf' : 'Academic.ttf';
    pdf.addFileToVFS(name, fontData[i]);
    pdf.addFont(name, 'Academic', weight);
  });
  return pdf;
  };
  let pdf=create();
  const parts:Blob[]=[];
  const width = 210, margin = 20, bottom = 270;
  let y = 25, page = 1, section = 0;
  const startPage = () => {
    pdf.setFillColor(style.accent);
    pdf.rect(0, 0, width, 5, 'F');
    y = 25;
    report(`بجهز صفحة ${page}…`);
  };
  function finish(){
    const count=pdf.getNumberOfPages();
    for(let i=1;i<=count;i++){
      pdf.setPage(i);
      pdf.setDrawColor(style.accent);
      pdf.line(margin,279,width-margin,279);
      pdf.setFont('Academic','normal');
      pdf.setFontSize(10);
      pdf.setTextColor(style.accent);
      pdf.text(String(parts.length*conversionLimits.premium.pages+i),width/2,286,{align:'center'});
    }
    pdf.setProperties({title});
    parts.push(pdf.output('blob'));
  }
  const nextPage = () => {
    ++page;
    if(pdf.getNumberOfPages()===conversionLimits.premium.pages){
      finish();
      pdf=create();
    }else pdf.addPage();
    startPage();
  };
  startPage();
  const write = async (text: string, kind: TextBlock['kind'] | 'title') => {
    const heading = kind === 'heading' || kind === 'title';
    const fontSize = kind === 'title' ? 27 : kind === 'heading' ? 19 : size;
    const lineHeight = fontSize * 0.47;
    const rtl = /[\p{Script=Arabic}]/u.test(text);
    const x = rtl ? width - margin : margin;
    pdf.setFont('Academic', heading ? 'bold' : 'normal');
    pdf.setFontSize(fontSize);
    const lines = pdf.splitTextToSize(text, width - margin * 2);
    if (heading && y + lineHeight * Math.min(lines.length + 1, 4) > bottom) nextPage();
    if (heading && lines.length <= 4) {
      pdf.setFillColor(style.tint);
      pdf.roundedRect(margin - 3, y - lineHeight + 1, width - 2 * margin + 6, lineHeight * lines.length + 4, 2, 2, 'F');
    }
    for (const line of lines) {
      if (y + lineHeight > bottom) nextPage();
      if(y===25){
        pdf.setFont('Academic',heading?'bold':'normal');
        pdf.setFontSize(fontSize);
        if(page%10===0){await new Promise(resolve=>setTimeout(resolve,0));signal.throwIfAborted()}
      }
      pdf.setTextColor(heading ? style.accent : '#182638');
      pdf.text(line, x, y, { align: rtl ? 'right' : 'left' });
      y += lineHeight;
    }
    y += heading ? 6 : 3;
  };
  await write(title, 'title');
  for (const [i, block] of blocks.entries()) {
    signal.throwIfAborted();
    const prefix = block.kind === 'heading' ? (++section + '  ') : block.kind === 'list' ? '•  ' : '';
    await write(prefix + block.text, block.kind);
    if (i % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  finish();
  return {parts,pages:page};
}
