import { z } from "zod";
import { digits } from "./agent";
export const extraction = z
  .object({
    title: z.string(),
    count: z.number().int(),
    lang: z.enum(["Arabic", "English", ""]),
    citation: z.enum(["APA", "Vancouver", "Harvard", ""]),
    references: z.number().int(),
    output: z.enum(["pdf", "word", "both", "pptx", ""]),
    headings: z.array(z.string()),
    summary: z.string(),
  })
  .strict();
export type Extracted = z.infer<typeof extraction>;
export const intake = z.object({
  kind: z.enum(["research", "deck"]),
  step: z.number().int().min(0).max(3),
  title: z.string(),
  n: z.number(),
  lang: z.enum(["English", "Arabic"]),
  student: z.string(),
  id: z.string(),
  university: z.string(),
  professor: z.string(),
  course: z.string(),
  notes: z.string(),
  content: z.string(),
  summary: z.string(),
  headings: z.array(z.string()),
  citation: z.enum(["APA", "Vancouver", "Harvard"]),
  refs: z.number(),
  output: z.enum(["pdf", "word", "both", "pptx"]),
  design: z.enum(["modern", "academic", "bold", "clinical"]),
  notesOn: z.boolean(),
  webImages: z.boolean().optional(),
});
export type Brief = z.infer<typeof intake>;
export function revise(b: Brief, message: string) {
  const t = digits(message).trim(),
    deck = b.kind === "deck",
    next = { ...b };
  const count = t.match(
    deck
      ? /(\d+)\s*(?:شرائح|شريح|سلايد|شرايح|slides?)/i
      : /(\d+)\s*(?:صفح|pages?)/i,
  );
  if (count) next.n = +count[1];
  else if (/^\d+$/.test(t) && b.step === 0) next.n = +t;
  if (/عربي|arabic/i.test(t)) next.lang = "Arabic";
  if (/انجليز|إنجليز|english/i.test(t)) next.lang = "English";
  if (/بدون مراجع|من غير مراجع|no references/i.test(t)) next.refs = 0;
  const ref = t.match(/(\d+)\s*(?:مراجع|مصادر|references?|sources?)/i);
  if (ref) next.refs = +ref[1];
  if (/vancouver/i.test(t)) next.citation = "Vancouver";
  if (/harvard/i.test(t)) next.citation = "Harvard";
  if (/\bAPA\b/i.test(t)) next.citation = "APA";
  const word = /\bword\b|وورد/i.test(t),
    pdf = /pdf/i.test(t);
  if (
    /الاتنين|الاثنين|both/i.test(t) ||
    (pdf && (deck ? /pptx|powerpoint/i.test(t) : word))
  )
    next.output = "both";
  else if (pdf) next.output = "pdf";
  else if (word && !deck) next.output = "word";
  else if (deck && /pptx|powerpoint/i.test(t)) next.output = "pptx";
  const marked = t.split(
    /[,;\n]|\s+(?=و?(?:اسمي|الاسم|الجامعة|الدكتور|جامعة |الرقم الجامعي|المادة|كود الطالب|id\b|professor:|university:))/i,
  );
  let personal = false;
  for (const raw of marked) {
    const v = raw.trim().replace(/^و(?=اسمي|ال|جامعة|id)/i, "");
    const patterns = {
      student: /^(?:اسمي|الاسم|اسم الطالب|student name|name)\s*[:=]?\s+(.+)/i,
      id: /^(?:الرقم الجامعي|كود الطالب|الآي دي|student id|id)\s*[:=]?\s*(\S+)/i,
      university: /^(?:الجامعة|الجامعه|جامعة|جامعه|university)\s*[:=]?\s+(.+)/i,
      professor:
        /^(?:الدكتور|اسم الدكتور|دكتور|professor|instructor)\s*[:=]?\s+(.+)/i,
      course: /^(?:المادة|الماده|course)\s*[:=]?\s+(.+)/i,
    };
    for (const k of Object.keys(patterns) as (keyof typeof patterns)[]) {
      const m = v.match(patterns[k]);
      if (m) {
        next[k] = m[1].trim().slice(0, 100);
        personal = true;
      }
    }
  }
  const title = t.match(
    /^(?:العنوان|عنوان البحث|title)\s*[:=]?\s+([^,\n]+)/i,
  )?.[1];
  if (
    b.step === 1 &&
    !personal &&
    /^[a-zA-Z\u0621-\u064A ]{3,75}$/.test(t) &&
    !/(عربي|انجليزي|العنوان|بدون|تخطي|التالي|مراجع|صفحة|عرض|english|word|pdf)/i.test(
      t,
    )
  ) {
    next.student = t;
    personal = true;
  }
  if (title) next.title = title.slice(0, 400);
  else if (!b.title && !personal && !/^\d+$/.test(t)) next.title = subject(t);
  const instruction = personal
    ? marked
        .filter(
          (x) =>
            !/^(?:و?اسمي|الاسم|اسم الطالب|student name|student id|id\b|جامعة|الجامعة|الدكتور|المادة|الرقم الجامعي|اسم الدكتور|name|university|course|professor|instructor)/i.test(
              x.trim(),
            ) && x.trim() !== next.student,
        )
        .join(", ")
    : t;
  if (instruction && !/^\d+$/.test(instruction))
    next.notes = [b.notes, instruction].filter(Boolean).join("\n");
  return next;
}
function subject(s: string) {
  return s
    .split(/\s+(?:عن|about|on)\s+/i)
    .pop()!
    .split(/[,\n]/)[0]
    .replace(
      /^(?:اعمل(?:لي)?|اكتب|عايز|لي|بحث|عرض|تقديمي|assignment|presentation|research|powerpoint)\s*/gi,
      "",
    )
    .replace(
      /\d+\s*(?:صفح\S*|شرائح|شريح\S*|سلايد\S*|شرايح|slides?|pages?).*/i,
      "",
    )
    .replace(/\s+(?:بالعربي|بالانجليزي|بالإنجليزي|in english|in arabic).*/i, "")
    .trim()
    .slice(0, 400);
}
export function begin(
  kind: Brief["kind"],
  request: string,
  content = "",
  x?: Extracted,
): Brief {
  const deck = kind === "deck";
  const base: Brief = {
    kind,
    step: 0,
    title: "",
    n: deck ? 12 : 8,
    lang: "English",
    student: "",
    id: "",
    university: "",
    professor: "",
    course: "",
    notes: "",
    content,
    summary: "",
    headings: [],
    citation: "APA",
    refs: deck && content ? 0 : deck ? 8 : 10,
    output: deck ? "pptx" : "pdf",
    design: "modern",
    notesOn: true,
  };
  const parsed = revise(base, content.slice(0, 4000));
  const b = revise(
    {
      ...parsed,
      notes: "",
      title: x?.title?.slice(0, 400) || "",
      n: x?.count && x.count > 0 ? x.count : parsed.n,
      lang: x?.lang || parsed.lang,
      refs: x && x.references >= 0 ? x.references : parsed.refs,
      citation: x?.citation || parsed.citation,
      output:
        x?.output && x.output !== (deck ? "word" : "pptx")
          ? x.output
          : parsed.output,
      summary: x?.summary.slice(0, 600) || "",
      headings: [
        ...new Set(
          x?.headings
            .map((h) => h.trim())
            .filter((h) => h && h.length <= 200) || [],
        ),
      ].slice(0, 14),
    },
    request,
  );
  if (/\s(?:عن|about|on)\s/i.test(request)) b.title = subject(digits(request));
  return b;
}
export function issue(b: Brief) {
  if (
    b.headings.length > 14 ||
    b.headings.some((h) => !h.trim() || h.length > 200) ||
    new Set(b.headings).size !== b.headings.length
  )
    return "اكتب حتى 14 عنوانًا مختلفًا بدون سطور فارغة.";
  if (b.title.trim().length < 2 || b.title.length > 400)
    return "اكتب عنوانًا من حرفين إلى 400 حرف.";
  if (
    !Number.isInteger(b.n) ||
    b.n < (b.kind === "deck" ? 4 : 1) ||
    b.n > (b.kind === "deck" ? 50 : 40)
  )
    return b.kind === "deck"
      ? "اختار من 4 إلى 50 شريحة."
      : "اختار من 1 إلى 40 صفحة.";
  if (!Number.isInteger(b.refs) || b.refs < 0 || b.refs > 40)
    return "عدد المراجع من 0 إلى 40.";
  if (
    b.notes.length + b.content.length + 1 >
    (b.kind === "deck" ? 60000 : 30000)
  )
    return "اختصر تعليمات المشروع أو محتوى الملف.";
  return "";
}
