import { z } from "zod";
export const tasks = [
  "research",
  "deck",
  "convert",
  "edit",
  "review",
  "scan",
  "quality",
  "refs",
  "coach",
  "pdf",
  "lab",
  "clarify",
] as const;
export type Task = (typeof tasks)[number];
export const decision = z
  .object({
    task: z.enum(tasks),
    question: z.string(),
    topic: z.string(),
    target: z.enum(["pdf", "pptx", "word-text", "word-image", ""]),
    operation: z.enum([
      "merge",
      "extract",
      "remove",
      "reorder",
      "rotate",
      "number",
      "watermark",
      "images",
      "",
    ]),
    argument: z.string(),
  })
  .strict();
export type Decision = z.infer<typeof decision>;
export const digits = (s: string) =>
  s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632)).replace(/،/g, ",");
export function local(s: string): Task | undefined {
  const t = s.toLowerCase().replace(/[\u064B-\u065F]/g, "");
  if (/(?:^|\s)(?:راجع|مراجعة|مراجعه)|قارن|rubric|review|طابق/.test(t))
    return "review";
  if (/تدرب|اتدرب|دربني|تدريب|coach|تمرن/.test(t)) return "coach";
  if (/جودة|جوده|quality|افحص/.test(t)) return "quality";
  if (
    /ترتيب الصفحات|دمج|ادمج|رتب الصفحات|تدوير|دور الصفحات|ترقيم|رقم الصفحات|علامة مائية|merge|rotate|watermark|حذف صفحات|احذف الصفح|استخرج الصفح|صور.*pdf/i.test(
      t,
    )
  )
    return "pdf";
  if (/استخرج النص|استخرج الكلام|اقر[اأ]|سكان|scan|ocr|فرغ|انسخ النص/.test(t))
    return "scan";
  if (/عدل|تعديل|استبدل|بدل|غير عنوان|edit|replace/.test(t)) return "edit";
  if (/حول.*(?:بحث|محاضرة|موضوع|ملف).*(?:عرض|شريح|شرائح|شرايح)/.test(t))
    return "deck";
  if (/حول|تحويل|convert|\b(pdf|pptx?|word|docx)\s*(to|ل|إلى|الى|→)/.test(t))
    return "convert";
  if (/تقرير معمل|lab report/.test(t)) return "lab";
  if (
    /عرض|بوربوينت|باور|برزنتيشن|شريح|شرائح|شرايح|powerpoint|slides?|presentation/.test(
      t,
    )
  )
    return "deck";
  if (/ابحث عن (مراجع|مصادر)|مراجع عن|مصادر عن/.test(t)) return "refs";
  if (/بحث عن|اكتب.*بحث|assignment|اسايمنت|أسايمنت|research/.test(t))
    return "research";
  if (/مراجع|مصادر|reference|sources?|pubmed/.test(t)) return "refs";
  if (/بحث|واجب/.test(t)) return "research";
}
export function operation(s: string): Decision["operation"] {
  if (/دمج|merge/i.test(s)) return "merge";
  if (/حذف|احذف|remove/i.test(s)) return "remove";
  if (/رتب|ترتيب|reorder/i.test(s)) return "reorder";
  if (/تدوير|دور|rotate/i.test(s)) return "rotate";
  if (/ترقيم|رقم الصفحات|number/i.test(s)) return "number";
  if (/علامة|watermark/i.test(s)) return "watermark";
  if (/استخرج|استخراج|extract/i.test(s)) return "extract";
  return /صور|image/i.test(s) ? "images" : "";
}
