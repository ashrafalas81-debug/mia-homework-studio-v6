import type { SlidePlan } from './types';
import { planetPortrait } from './curatedVisuals';

const topics = [
  { pattern: /glenoid|bankart|shoulder (?:joint|instability)|مفصل الكتف/i, query: 'shoulder glenoid humeral head labeled anterior anatomy', hint: 'رسم تشريحي واضح يبيّن الـglenoid والـhumeral head' },
  { pattern: /rotator cuff|supraspinatus|عضلات الكتف/i, query: 'rotator cuff muscles labeled anatomy supraspinatus', hint: 'رسم تشريحي مُسمّى لعضلات الكفة المدورة' },
  { pattern: /brain anatomy|cerebral lobes|تشريح الدماغ/i, query: 'brain anatomy labeled cerebral lobes', hint: 'رسم يُظهر فصوص المخ بأسماء واضحة' },
] as const;

export function visualPlan(slide: SlidePlan) {
  const portrait = planetPortrait(slide.title);
  if (portrait) return { query: portrait.subject + ' NASA full disk spacecraft image', hint: 'صورة مركبة فضائية تُظهر كوكب ' + portrait.subject + '، مع ذكر المصدر.', mode: 'image' as const, required: true, allowGray: false };
  if (/rotator cuff muscles|عضلات الكفة/i.test(slide.title)) return {
    query: 'four rotator cuff muscles labeled anterior posterior views',
    hint: 'رسم أو لوحتان توضح العضلات الأربع. منظر خلفي وحده ما يكفيش.',
    mode: 'image' as const, required: true, allowGray: false,
  };
  if (/landmarks|labeling exercise|تحديد المعالم/i.test(slide.title)) return {
    query: slide.title + ' labeled anatomy diagram',
    hint: 'رسم مُسمّى يوضح كل المعالم اللي الطالب مطلوب منه يحددها.',
    mode: 'image' as const, required: true, allowGray: false,
  };
  const key = slide.title;
  if (['comparison','steps','cycle','timeline','checklist'].includes(slide.layout) && /questions?|quiz|sequence|force couples|mechanics|review|أسئلة|مراجعة/i.test(key))
    return {query:key,hint:'مخطط مناسب للمفهوم.',mode:'diagram' as const,required:false,allowGray:false};
  const match = topics.find(item => item.pattern.test(key));
  const query = match?.query || [slide.title, slide.keyMessage, 'educational illustration'].filter(Boolean).join(' ').slice(0, 110);
  if (match) return { query, hint: match.hint, mode: 'image' as const, required: true, allowGray: /glenohumeral|joint overview|joint capsule|brain anatomy/i.test(slide.title) };
  if (['table', 'comparison', 'chart', 'stat', 'stats'].includes(slide.layout))
    return { query, hint: 'جدول أو رسم يوضح المقارنة من أرقام المرجع المتاحة.', mode: 'diagram' as const, required: false, allowGray: false };
  if (['steps', 'timeline', 'cycle', 'hierarchy'].includes(slide.layout) || /practice|recall|learning|schedule|مذاكرة|استرجاع/i.test(key))
    return { query, hint: 'رسم خطوات أو مخطط يوضح الفكرة. لو هترفع صورة، اختار واحدة بتشرح نفس الخطوات.', mode: 'diagram' as const, required: false, allowGray: false };
  if (slide.layout === 'cover')
    return { query, hint: 'الغلاف مناسب بتصميم بسيط. لو هترفع صورة، اختار صورة مباشرة عن موضوع العرض.', mode: 'none' as const, required: false, allowGray: false };
  const photo = ['image_points', 'image_full'].includes(slide.layout);
  return { query, hint: photo ? 'اختار صورة بتوضح الفكرة الرئيسية المكتوبة في عنوان الشريحة.' : 'الأيقونات والقالب كافيين هنا. أضف صورة لو هتوضح نقطة في الشريحة.', mode: photo ? 'image' as const : 'none' as const, required: photo, allowGray: false };
}
