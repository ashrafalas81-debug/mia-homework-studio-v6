import type { Conversion } from '../routes';

export const conversionLimits = {
  premium: { bytes: 50 * 1024 * 1024, characters: 800_000, words: 100_000, pages: 200, slides: 200 },
  pdf: { bytes: 60 * 1024 * 1024, maxPages: 500, batch: 100 },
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
    throw new Error('قسّم النص لأجزاء لحد 100 ألف كلمة و800 ألف حرف لكل جزء.');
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

// Ranges point into the original paste so switching parts cannot drop a boundary word.
export function pasteRanges(value:string,words=conversionLimits.premium.words as number,chars=conversionLimits.premium.characters as number){
  const ranges:{start:number;end:number}[]=[];
  let start=0,count=0;
  for(const match of value.matchAll(/\S+/gu)){
    const end=match.index+match[0].length;
    if(count>=words||end-start>chars){
      if(match.index>start)ranges.push({start,end:match.index});
      start=match.index;
      count=0;
    }
    count++;
  }
  if(start<value.length)ranges.push({start,end:value.length});
  return ranges;
}
