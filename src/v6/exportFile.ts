/** One place that builds every downloadable file, used by the download menu and by chat buttons. */
import { download, filename } from '../files';
import { researchPdf, researchWord } from './docExport';
import { DEFAULT_DOC_STYLE } from './docDesign';
import { exportDeckPdf, exportPptx } from './slides';
import { themeOf } from './engine';
import type { V6Project } from './types';

export const FILE_LABELS: Record<string, string> = {
  editable:'PowerPoint قابل للتعديل', premium_pdf: '🖼️ PDF تصميم (صور فقط)', classic_pdf: '📄 PDF (نص قابل للنسخ)', word: '📘 Word Premium', pptx: '🎞️ PowerPoint', deck_pdf: '📕 PDF العرض',
};
export const filesFor = (p: V6Project) => (p.kind === 'deck' ? ['pptx','editable', 'deck_pdf'] : ['classic_pdf', 'word', 'premium_pdf']);

export async function exportFile(p: V6Project, kind: string, progress: (s: string) => void): Promise<string> {
  if (p.status === 'working') throw new Error('استنى لحد ما العملية الحالية تخلص قبل التحميل.');
  const total = p.kind === 'deck' ? p.slides?.length || 0 : p.outline?.length || 0;
  const available = p.kind === 'deck' ? p.slides?.filter(slide => slide.status === 'done' && slide.html).length : p.sections?.filter(Boolean).length;
  if (!available) throw new Error('مفيش محتوى جاهز للتحميل لسه.');
  const requested = p.kind === 'deck' ? p.dk?.slides || total : total;
  const missingImages = p.kind === 'deck' ? (p.slides || []).flatMap((slide, index) => slide.visualReview === 'needs-image' ? [index + 1] : []) : [];
  const partial = available < total || total !== requested;
  if (partial && !confirm(`الملف الحالي فيه ${available} من ${requested} أجزاء. تحب تنزّله كمسودة؟`)) return 'تم إلغاء التحميل';
  if (missingImages.length && !confirm('فيه شرائح محتاجة صورة مطابقة: ' + missingImages.join('، ') + '. تنزّلها كمسودة؟')) return 'تم إلغاء التحميل';
  const name = filename(p.title) + (partial || missingImages.length ? '-draft' : '');
  const rtl = (p.ro?.language || p.dk?.language) === 'Arabic';
  if (kind === 'premium_pdf') {
    const { buildPremiumPdf } = await import('./docDesign');
    const r = await buildPremiumPdf(p, p.docStyle || DEFAULT_DOC_STYLE, progress);
    if(p.delivery && p.ro && r.pages!==p.ro.pages && !confirm('عدد الصفحات الفعلي '+r.pages+' والمطلوب '+p.ro.pages+'. تحب تنزّل النسخة الحالية؟ تقدر تلغي وتطلب تعديل الطول من الشات.')) return 'لم يتم التنزيل. عدد الصفحات الفعلي '+r.pages;
    download(r.blob, name + '.pdf');
    return `PDF جاهز: ${r.pages} صفحة${p.ro && r.pages !== p.ro.pages ? ` (العدد المطلوب ${p.ro.pages})` : ''}`;
  }
  if (kind === 'classic_pdf') { progress('بجهز PDF…'); const r = await researchPdf(p); download(r.blob, name + '-classic.pdf'); return `PDF كلاسيكي جاهز: ${r.pages} صفحة`; }
  if (kind === 'word') { progress('بجهز Word…'); download(await researchWord(p), name + '.docx'); return 'ملف Word جاهز'; }
  if(kind==='editable'){
    const {editableDeck}=await import('./editable');
    download(await editableDeck(p.title,p.slides!,themeOf(p),rtl,progress),name+'-editable.pptx');
    return 'نسخة قابلة للتعديل. راجع الخطوط قبل العرض.';
  }
  if (kind === 'pptx') { const b = await exportPptx(p.title, p.slides!, themeOf(p), rtl, i => progress(`بجهز الشريحة ${i}…`)); download(b, name + '.pptx'); return 'ملف PowerPoint جاهز'; }
  if (kind === 'deck_pdf') { const b = await exportDeckPdf(p.slides!, themeOf(p), rtl, i => progress(`بجهز الشريحة ${i}…`)); download(b, name + '.pdf'); return 'PDF العرض جاهز'; }
  throw new Error('نوع ملف غير معروف');
}
