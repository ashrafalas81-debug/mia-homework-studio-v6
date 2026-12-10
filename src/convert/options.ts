import type { Conversion } from '../routes';

export const conversionLimits = {
  premium: { bytes: 15 * 1024 * 1024, characters: 90_000, words: 12_000, pages: 40 },
  pdf: { bytes: 20 * 1024 * 1024, wordPages: 30, deckPages: 50, fullDeckPages: 100 },
} as const;

export const palettes = {
  university: { label: 'جامعي', accent: '#324e91', tint: '#edf2ff' },
  clinical: { label: 'طبي', accent: '#136b69', tint: '#e7f5f1' },
  simple: { label: 'بسيط', accent: '#544263', tint: '#f2edf7' },
} as const;
export type Palette = keyof typeof palettes;

export const conversions: { id: Conversion; title: string; description: string; badge: string }[] = [
  { id: 'premium-pdf', title: 'PDF Premium', description: 'نسّق نص أو Word في PDF بخط كبير وقالب ألوان واضح.', badge: 'TXT / DOCX → PDF' },
  { id: 'pdf-to-word', title: 'PDF إلى Word', description: 'احتفظ بشكل الصفحة وصورها، أو استخرج النص للتعديل.', badge: 'PDF → DOCX' },
  { id: 'powerpoint-to-file', title: 'PowerPoint إلى PDF أو Word', description: 'حوّل عرض PPTX موجود مع الحفاظ على ترتيب الشرائح وشكلها.', badge: 'PPTX → PDF / DOCX' },
  { id: 'pdf-to-powerpoint', title: 'PDF إلى PowerPoint', description: 'حوّل الصفحات المختارة لشرائح مع الحفاظ على شكلها.', badge: 'PDF → PPTX' },
];

export type TextBlock = { kind: 'heading' | 'body' | 'list'; text: string };

export function makeTextBlocks(text: string): TextBlock[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    if (/^#{1,6}\s/.test(line)) return { kind: 'heading', text: line.replace(/^#{1,6}\s+/, '') };
    if (/^[-*•]\s/.test(line)) return { kind: 'list', text: line.replace(/^[-*•]\s+/, '') };
    return { kind: 'body', text: line };
  });
}

export function validateContent(blocks: TextBlock[]) {
  const text = blocks.map(block => block.text).join('\n').trim();
  if (!text) throw new Error('ضيف نص فيه محتوى عشان تبدأ.');
  if (text.length > conversionLimits.premium.characters || text.split(/\s+/).length > conversionLimits.premium.words) {
    throw new Error('النص أكبر من الحد المتاح. اختار جزء أقصر من الملف.');
  }
}

export function selectedPages(first: number, last: number, total: number, limit: number) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last > total || last < first) {
    throw new Error('اختار نطاق صفحات صحيح داخل الملف.');
  }
  if (last - first + 1 > limit) {
    throw new Error(`اختار لحد ${limit} صفحة في العملية الواحدة.`);
  }
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}
