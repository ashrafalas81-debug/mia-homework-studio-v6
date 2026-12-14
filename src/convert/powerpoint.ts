import { headers } from '../store';
import { openPdf } from './pdf';

export const pptxMaxBytes = 50 * 1024 * 1024;

export async function renderPowerPoint(file: File, signal: AbortSignal) {
  if (!/\.pptx$/i.test(file.name) || file.size < 4 || file.size > pptxMaxBytes) {
    throw new Error('اختار ملف PPTX بحجم لحد ٥٠ ميجا.');
  }
  const local = await (await import('./imageDeck')).imageDeck(file,signal).catch(()=>undefined);
  signal.throwIfAborted();
  if(local){
    const pdf=await openPdf(new File([local],'slides.pdf',{type:'application/pdf'}),signal,60*1024*1024);
    return {blob:local,pdf,count:pdf.document.numPages};
  }
  const session = file.size>15*1024**2 ? new Response('{}',{status:503}) : await fetch('/api/convert/pptx-ticket', {
    method: 'POST', signal,
    headers: { ...await headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ size: file.size }),
  });
  const access = await session.json().catch(() => null);
  if(session.status===503){
    const blob=await (await import('./simpleDeck')).simpleDeck(file,signal).catch(()=>undefined);
    signal.throwIfAborted();
    if(blob){
      const pdf=await openPdf(new File([blob],'slides.pdf',{type:'application/pdf'}),signal,60*1024*1024);
      return {blob,pdf,count:pdf.document.numPages,approximate:true};
    }
  }
  if (!session.ok || !access?.url || !access?.ticket)
    throw new Error(access?.message || 'للملفات المعقدة جرّب تقسيم العرض أو تصديره PDF من PowerPoint.');
  const response = await fetch(access.url,  {
    method: 'POST', body: file, signal,
    headers: { Authorization: 'Bearer ' + access.ticket, 'Content-Type': 'application/octet-stream' },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message || (response.status === 413 ? 'حجم الملف أكبر من الحد المتاح على السيرفر.' : 'مقدرناش نحوّل العرض.'));
  }
  const count = Number(response.headers.get('X-Slide-Count'));
  const blob = await response.blob();
  const pdf = await openPdf(new File([blob], 'slides.pdf', { type: 'application/pdf' }), signal, 30 * 1024 * 1024);
  if (pdf.document.numPages !== count) {
    await pdf.close();
    throw new Error('عدد الصفحات الناتج مختلف عن عدد الشرائح. جرّب حفظ العرض من PowerPoint وإعادة التحويل.');
  }
  return { blob, pdf, count };
}

export async function slidesToWord(pdf: Awaited<ReturnType<typeof openPdf>>['document'], signal: AbortSignal, progress: (current: number) => void, pages = Array.from({ length: pdf.numPages }, (_, i) => i + 1)) {
  const { Document, ImageRun, Packer, Paragraph, AlignmentType, PageOrientation } = await import('docx');
  const children: InstanceType<typeof Paragraph>[] = [];
  for (const i of pages) {
    signal.throwIfAborted();
    progress(i);
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(1600 / base.width, 1200 / base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    try {
      const task = page.render({ canvas, viewport });
      const cancel = () => task.cancel();
      signal.addEventListener('abort', cancel, { once: true });
      try { await task.promise; } finally { signal.removeEventListener('abort', cancel); }
      signal.throwIfAborted();
      const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('مقدرناش نجهز صورة الشريحة.')), 'image/jpeg', 0.92));
      const scale = Math.min(1000 / viewport.width, 690 / viewport.height);
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER, pageBreakBefore: i !== pages[0],
        children: [new ImageRun({ type: 'jpg', data: new Uint8Array(await image.arrayBuffer()), transformation: {
          width: Math.floor(viewport.width * scale), height: Math.floor(viewport.height * scale),
        }, altText: { title: 'Slide ' + i, description: 'PowerPoint slide ' + i, name: 'slide-' + i } })],
      }));
    } finally {
      page.cleanup();
      canvas.width = canvas.height = 0;
    }
  }
  signal.throwIfAborted();
  return Packer.toBlob(new Document({ sections: [{ properties: { page: {
    size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE },
    margin: { top: 430, bottom: 430, left: 550, right: 550 },
  } }, children }] }));
}
