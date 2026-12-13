import { PDFDocument, degrees } from 'pdf-lib';
import type { ReadPdf } from '../convert/pdf';
import type { Placement } from './office';
import type { Proposal } from '../../shared/fileEdit';

export async function renderPage(pdf: ReadPdf, number: number) {
  const page = await pdf.document.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: 1500 / Math.max(base.width, base.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
  return { canvas, width: base.width, height: base.height };
}

type Preview = Awaited<ReturnType<typeof renderPage>>;

// Look for a continuous low-contrast strip rather than assuming a white cover.
export function suggestStyle({ canvas, height }: Preview): Placement {
  const sample = document.createElement('canvas');
  sample.width = 96;
  sample.height = 100;
  const ctx = sample.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0, 96, 100);
  const pixels = ctx.getImageData(0, 0, 96, 100).data;
  let start = 12, top = 64, longest = 0, light = true;
  for (let row = 12; row < 96; row++) {
    let low = 255, high = 0;
    for (let col = 8; col < 88; col++) {
      const i = (96*row+col)*4;
      const l = pixels[i]*.3 + pixels[i+1]*.59 + pixels[i+2]*.11;
      low = Math.min(low,l);
      high = Math.max(high,l);
    }
    if (high-low > 28) start = row+1;
    if (row-start+1 > longest) {
      longest = row-start+1;
      top = start+1;
      light = high > 134;
    }
  }
  return { top: longest < 6 ? 65 : top, size: Math.max(10, Math.min(16, Math.floor(height*.016))), color: light ? '#142d48' : '#ffffff' };
}

export function drawLayer(page: Preview, plan: Proposal, style: Placement, image?: HTMLImageElement) {
  const canvas = document.createElement('canvas');
  const factor = Math.min(3, 2600 / Math.max(page.width, page.height));
  canvas.width = Math.round(page.width*factor);
  canvas.height = Math.round(page.height*factor);
  const ctx = canvas.getContext('2d')!;
  const {width, height} = canvas;
  const maxWidth = width*.86;
  let y = height*style.top/100;
  if (image) {
    const scale = Math.min(maxWidth/image.width, (style.size/40)*height/image.height);
    const w = image.width*scale, h = image.height*scale;
    ctx.drawImage(image, (width-w)/2, y, w, h);
    y += h;
  } else {
    const size = style.size * factor;
    ctx.font = '700 ' + size + 'px Cairo, sans-serif';
    ctx.fillStyle = style.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const advance = size * 1.65;
    const line = (value: string) => {
      ctx.fillText(value, width/2, y+advance/2);
      y += advance;
    };
    for (const paragraph of plan.text.split('\n')) {
      ctx.direction = /\p{Script=Arabic}/u.test(paragraph) ? 'rtl' : 'ltr';
      let buffer = '';
      for (const word of paragraph.split(/\s+/)) {
        if (ctx.measureText(word).width > maxWidth) throw new Error('فيه كلمة أطول من عرض الصفحة. صغّر الخط أو قسّمها.');
        const next = buffer ? buffer+' '+word : word;
        if (ctx.measureText(next).width > maxWidth) { line(buffer); buffer = word; }
        else buffer = next;
      }
      line(buffer);
    }
  }
  return { canvas, fits: y <= height };
}

export async function applyPdf(file: File, plan: Proposal, preview: Preview, layer: HTMLCanvasElement) {
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  const page = plan.action === 'page'
    ? pdf.insertPage(plan.unit, [preview.width, preview.height])
    : pdf.getPage(plan.unit-1);
  const {x,y,width,height} = page.getCropBox();
  const angle = (page.getRotation().angle%360+360)%360;
  const png = await pdf.embedPng(layer.toDataURL('image/png'));
  page.drawImage(png, {
    x: x + ([90,180].includes(angle) ? width : 0),
    y: y + ([180,270].includes(angle) ? height : 0),
    width: preview.width, height: preview.height, rotate: degrees(angle),
  });
  const result = await pdf.save({ updateFieldAppearances: false });
  return new Blob([new Uint8Array(result)], { type: 'application/pdf' });
}
