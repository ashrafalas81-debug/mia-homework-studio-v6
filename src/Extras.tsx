import { useState, useEffect, useRef } from "react";
import { download, pdfWork } from "./files";
import { readFile } from "./v6/readFile";
import { ref, type Source, sectionSourceIds } from "../shared/model";
import { api } from "./store";
import type { V6Project } from "./v6/types";
import { snapshot, type Ctx } from "./v6/engine";
import "./extras.css";

export const ops = {
  merge: "دمج",
  extract: "استخراج صفحات",
  remove: "حذف صفحات",
  reorder: "ترتيب الصفحات",
  rotate: "تدوير 90°",
  number: "ترقيم",
  watermark: "علامة مائية",
  images: "صور إلى PDF",
};
const labels = [
  "Smart Scanner",
  "PDF Toolbox",
  "Reference Assistant",
  "Presentation Coach",
  "فحص الجودة",
  "الإصدارات",
];
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
function save(text: string, name: string) {
  download(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
    name + ".txt",
  );
}

export function inspect(parts: string[], p?: V6Project) {
  const issues: string[] = [];
  const seen = new Set<string>();
  if (!parts.length) issues.push("مفيش محتوى للمراجعة.");
  parts.forEach((s, i) => {
    const key = s.trim().toLowerCase().replace(/\s+/g, " ");
    if (!key) issues.push("جزء " + (i + 1) + " فارغ أو مصوّر.");
    if (key.length > 30 && seen.has(key))
      issues.push("تكرار في الجزء " + (i + 1));
    seen.add(key);
    if (
      /\b(todo|undefined|lorem ipsum|placeholder|citation needed)\b|�|\[object Object\]/i.test(
        s,
      )
    )
      issues.push("راجع نص مؤقت أو رمز تالف في الجزء " + (i + 1));
    if (p?.slides && words(s) > 65)
      issues.push("اختصر الشريحة " + (i + 1) + " · " + words(s) + " كلمة");
  });
  p?.slides?.forEach((s, i) => {
    if (s.status !== "done" || !s.html)
      issues.push("الشريحة " + (i + 1) + " غير مكتملة");
    if (s.visualReview === "needs-image")
      issues.push("راجع صورة الشريحة " + (i + 1));
  });
  p?.sections?.forEach((s, i) => {
    if (
      s &&
      sectionSourceIds(s).some(
        (id) => !p.sources.some((r) => r.id === id && !r.retracted),
      )
    )
      issues.push("إحالة غير متاحة في القسم " + (i + 1));
  });
  for (const h of p?.ro?.requiredHeadings || [])
    if (
      !p?.sections?.some(
        (s) => s?.heading.trim().toLowerCase() === h.trim().toLowerCase(),
      )
    )
      issues.push("راجع العنوان المطلوب · " + h);
  if (p?.ro && p.sources.length < p.ro.minRefs)
    issues.push("عدد المراجع أقل من المطلوب");
  return issues.length
    ? issues.join("\n")
    : "لم تظهر مشكلات في الفحص النصي المبدئي.";
}

export function Coach({ parts, notes }: { parts: string[]; notes: string[] }) {
  const [minutes, setMinutes] = useState(10);
  const [index, setIndex] = useState(0);
  const [start, setStart] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (start) {
      const t = setInterval(
        () => setElapsed(Math.floor((Date.now() - start) / 1000)),
        500,
      );
      return () => clearInterval(t);
    }
  }, [start]);
  const slot = Math.round((minutes * 60) / parts.length);
  const line = parts[index] || "";
  const seconds = Math.ceil(words(notes[index]?.trim() || line) / 2);
  return (
    <>
      <label>
        مدة العرض بالدقائق
        <input
          type="number"
          min={1}
          max={180}
          value={minutes}
          onChange={(e) =>
            setMinutes(Math.max(1, Math.min(180, +e.target.value)))
          }
        />
      </label>
      <strong>
        شريحة {index + 1} / {parts.length} · الهدف {slot} ثانية لكل شريحة
      </strong>
      <p dir="auto">{line.slice(0, 450)}</p>
      <p dir="auto">
        {notes[index] ||
          "اشرح الفكرة الأساسية بمثال، واربطها بالشريحة التالية."}
      </p>
      <small>
        وقت قراءة {notes[index]?.trim() ? "الملاحظات" : "النص"} حوالي {seconds}{" "}
        ثانية بمعدل 120 كلمة في الدقيقة.{" "}
        {seconds > slot ? "اختصر التفاصيل." : ""}{" "}
        {words(line) > 65 ? "انقل التفاصيل لملاحظات المتحدث." : ""}
      </small>
      <b>
        {elapsed} ثانية{" "}
        {elapsed > minutes * 60
          ? "· انتهى وقت العرض"
          : elapsed > (index + 1) * slot
            ? "· انتقل للنقطة التالية"
            : ""}
      </b>
      <div>
        <button disabled={!index} onClick={() => setIndex(index - 1)}>
          السابق
        </button>{" "}
        <button
          onClick={() => {
            if (start) setStart(0);
            else {
              setIndex(0);
              setElapsed(0);
              setStart(Date.now());
            }
          }}
        >
          {start ? "إيقاف" : "ابدأ التدريب"}
        </button>{" "}
        <button
          disabled={index >= parts.length - 1}
          onClick={() => setIndex(index + 1)}
        >
          التالي
        </button>
      </div>
    </>
  );
}

export default function Extras({
  p,
  act,
  busy,
}: {
  p?: V6Project;
  act?: (job: (ctx: Ctx) => Promise<void>) => void;
  busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, choose] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [op, setOp] = useState("merge");
  const [arg, setArg] = useState("");
  const [text, setText] = useState("");
  const [query, setQuery] = useState(p?.title.slice(0, 200) || "");
  const [sources, setSources] = useState<Source[]>(p?.sources || []);
  const [style, setStyle] = useState<Parameters<typeof ref>[1]>("APA");
  const [mode, setMode] = useState("scientific");
  const [status, report] = useState("");
  const [running, setRunning] = useState(false);
  const ac = useRef<AbortController | null>(null);
  useEffect(() => () => ac.current?.abort(), []);
  const [visible, show] = useState(false);
  function open(i: number) {
    show(true);
    if (p && i === 2) setSources(p.sources);
    choose(i);
    setFiles([]);
    setText("");
    report("");
    setArg("");
    dialog.current?.showModal();
  }
  async function run() {
    const ctl = new AbortController();
    ac.current = ctl;
    setRunning(true);
    report("لحظة…");
    try {
      if (tab === 1) {
        if (files.reduce((n, f) => n + f.size, 0) > 60 * 1024 * 1024)
          throw Error("اختار ملفات مجموعها أقل من 60 ميجا.");
        const blob = await pdfWork(files, op, arg, arg, report);
        ctl.signal.throwIfAborted();
        download(blob, "Homework-" + op + ".pdf");
        report("تم تجهيز النسخة.");
      } else if (tab === 2) {
        const result = await api(
          "v6/sources",
          { queries: [query.trim()], want: 8, mode, recentYears: 0 },
          ctl.signal,
        );
        setSources(result.sources);
        report(result.sources.length + " نتائج · " + result.via);
      } else {
        const result = await readFile(files[0], report, ctl.signal);
        setText(result.text);
        report(result.warnings.join(" "));
      }
    } catch (e) {
      report(ctl.signal.aborted ? "تم الإيقاف" : (e as Error).message);
    } finally {
      setRunning(false);
      ac.current = null;
    }
  }
  const parts =
    !visible || (tab !== 4 && tab !== 3)
      ? []
      : p?.slides?.map(
          (s) =>
            new DOMParser()
              .parseFromString(s.html, "text/html")
              .body.textContent?.trim() || s.plan.content,
        ) ||
        p?.sections?.map(
          (s) => s?.paragraphs.map((x) => x.text).join(" ") || "",
        ) ||
        text.split(/\[(?:Slide|Page)\s+\d+\]|\n\s*\n/i).filter((s) => s.trim());
  const multi = tab === 1 && ["merge", "images"].includes(op);
  const refs = tab !== 2 ? "" : sources.map((s) => ref(s, style)).join("\n\n");
  const buttons = p
    ? [4, 2, ...(p.kind === "deck" ? [3] : []), 5]
    : [0, 1, 2, 3, 4];
  return (
    <>
      {p ? (
        <button className="back" disabled={busy} onClick={() => open(4)}>
          مراجعة
        </button>
      ) : (
        <section className="extra-links">
          {buttons.map((i) => (
            <button key={i} onClick={() => open(i)}>
              {labels[i]}
            </button>
          ))}
        </section>
      )}
      <dialog
        dir="rtl"
        onClose={() => show(false)}
        ref={dialog}
        className="extras"
        onCancel={(e) => {
          if (running) e.preventDefault();
        }}
      >
        <div>
          <button disabled={running} onClick={() => dialog.current?.close()}>
            إغلاق ×
          </button>
          {p &&
            buttons.map((i) => (
              <button
                key={i}
                aria-pressed={i === tab}
                onClick={() => open(i)}
                disabled={running}
              >
                {labels[i]}
              </button>
            ))}
        </div>
        <h2>{labels[tab]}</h2>
        <fieldset disabled={running} key={tab}>
          {tab === 1 && (
            <>
              <select
                aria-label="العملية"
                value={op}
                onChange={(e) => {
                  setOp(e.target.value);
                  setFiles([]);
                  setArg("");
                  report("");
                }}
              >
                {Object.entries(ops).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              {["extract", "remove", "reorder", "watermark"].includes(op) && (
                <input
                  dir="ltr"
                  placeholder={
                    op === "watermark" ? "Watermark (Latin)" : "1-3,5,4"
                  }
                  value={arg}
                  onChange={(e) => setArg(e.target.value)}
                />
              )}
            </>
          )}
          {tab === 2 ? (
            <>
              <input
                value={query}
                maxLength={200}
                placeholder="موضوع البحث بالإنجليزية"
                dir="auto"
                onChange={(e) => setQuery(e.target.value)}
              />
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="scientific">طبي · PubMed</option>
                <option value="general">عام · Crossref</option>
              </select>
              <button disabled={query.trim().length < 2} onClick={run}>
                ابحث عن مراجع
              </button>
              <select
                value={style}
                onChange={(e) => setStyle(e.target.value as typeof style)}
              >
                {["APA", "Vancouver", "Harvard"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              {!!sources.length && (
                <button onClick={() => save(refs, "References")}>
                  تنزيل المراجع
                </button>
              )}
              {sources.map((s) => (
                <details key={s.id} dir="auto">
                  <summary>{ref(s, style)}</summary>
                  {s.abstract}
                  <br />
                  {/^https?:\/\//i.test(s.url) && (
                    <a href={s.url} target="_blank" rel="noreferrer">
                      المصدر
                    </a>
                  )}
                </details>
              ))}
            </>
          ) : (
            !p && (
              <>
                <small>
                  {tab === 1
                    ? "المعالجة على جهازك. راجع ترتيب الملفات قبل التنزيل."
                    : tab === 3
                      ? "ارفع PPTX أو افصل بين الشرائح بسطر فارغ."
                      : "ارفع ملفًا أو صورة. قراءة الصور والصفحات المصوّرة قد تستخدم الذكاء الاصطناعي على السيرفر."}
                </small>
                <input
                  type="file"
                  key={op}
                  multiple={multi}
                  accept={
                    tab === 1
                      ? op === "images"
                        ? "image/jpeg,image/png,image/webp"
                        : ".pdf"
                      : tab === 3
                        ? ".pptx"
                        : ".pdf,.docx,.pptx,.txt,.png,.jpg,.jpeg,.webp"
                  }
                  onChange={(e) => {
                    setFiles(Array.from(e.target.files || []));
                    report("");
                    setText("");
                  }}
                />
                {multi &&
                  files.map((f, i) => (
                    <div key={i}>
                      {f.name}{" "}
                      <button
                        disabled={!i}
                        onClick={() => {
                          const a = files.slice();
                          a.splice(i - 1, 0, ...a.splice(i, 1));
                          setFiles(a);
                        }}
                      >
                        ↑
                      </button>
                    </div>
                  ))}
                <button disabled={!files.length} onClick={run}>
                  {tab === 1 ? "تنفيذ وتنزيل" : "قراءة الملف"}
                </button>
                {tab !== 1 && (
                  <textarea
                    dir="auto"
                    rows={5}
                    placeholder="أو الصق النص هنا"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                )}
              </>
            )
          )}
          {tab === 0 && text && (
            <>
              <strong>
                {words(text)} كلمة · {text.length} حرف
              </strong>
              <button
                onClick={() =>
                  setText(
                    text
                      .replace(/[ \t]+/g, " ")
                      .replace(/\n{3,}/g, "\n\n")
                      .trim(),
                  )
                }
              >
                تنظيف المسافات
              </button>
              {text
                .split(/\n/)
                .filter((l) =>
                  /deadline|due date|references?|pages?|words?|slides?|تسليم|مراجع|صفحات|كلم[ةا]|شرائح|شريحة/i.test(
                    l,
                  ),
                )
                .slice(0, 6)
                .map((l, i) => (
                  <small dir="auto" key={i}>
                    متطلب محتمل · {l.slice(0, 250)}
                  </small>
                ))}
              <button
                onClick={() =>
                  navigator.clipboard.writeText(text).then(
                    () => report("تم النسخ"),
                    () => report("حدّد النص وانسخه يدويًا"),
                  )
                }
              >
                نسخ النص
              </button>
              <button onClick={() => save(text, "Scan")}>تنزيل النص</button>
            </>
          )}
          {tab === 4 && (
            <p>
              {inspect(parts, p)}
              {"\n"}الفحص لا يتحقق من صحة المعلومات أو شكل النسخة المطبوعة.
            </p>
          )}
          {visible && tab === 3 && !!parts.length && (
            <Coach
              key={text.length}
              parts={parts}
              notes={p?.slides?.map((s) => s.notes) || []}
            />
          )}
          {tab === 5 && p && (
            <>
              <small>
                يُحفظ المشروع تلقائيًا على هذا الجهاز. اختر الحالة السابقة
                للتعديل.
              </small>
              {!p.history?.length && "لا توجد إصدارات سابقة."}
              {p.history
                ?.slice()
                .reverse()
                .map((v, i) => (
                  <button
                    key={i}
                    disabled={busy}
                    onClick={() => {
                      if (
                        !confirm("استعادة النسخة؟ سيتم حفظ الوضع الحالي أولًا.")
                      )
                        return;
                      act?.(async (ctx) => {
                        snapshot(ctx, "قبل الاسترجاع");
                        ctx.update((q) => {
                          const x = structuredClone(v);
                          if (x.sections) q.sections = x.sections;
                          if (x.slides) q.slides = x.slides;
                          if (x.style) q.style = x.style;
                          if (x.coverInfo) q.coverInfo = x.coverInfo;
                          Object.assign(q, x.extra);
                        });
                      });
                      dialog.current?.close();
                    }}
                  >
                    {i + 1} · {v.label}
                  </button>
                ))}
            </>
          )}
        </fieldset>
        <div role="status">{status}</div>
        {running && tab !== 1 && (
          <button onClick={() => ac.current?.abort()}>إيقاف</button>
        )}
      </dialog>
    </>
  );
}
