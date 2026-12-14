import { useState } from "react";
import { issue, type Brief } from "../../shared/intake";
import { DEFAULT_FORMAT, DEFAULT_DOC_STYLE } from "../v6/docDesign";
import { DEFAULT_STYLE } from "../v6/templates";
import { researchReview } from "../v6/researchReview";
import { exportFile, FILE_LABELS } from "../v6/exportFile";
import { inspect } from "../Extras";
import type { V6Project } from "../v6/types";
export const draftKey = "mia:agent:brief:2";
export function applyBrief(p: V6Project, b: Brief) {
  const student = [b.student, b.id && "ID " + b.id].filter(Boolean).join(" · ");
  p.cover = {
    ...p.cover,
    student,
    university: b.university,
    professor: b.professor,
    course: b.course,
  };
  const notes = [b.notes, b.content].filter(Boolean).join("\n");
  p.delivery = b.output;
  if (b.kind === "deck") {
    p.dk = {
      topic: b.title,
      content: notes,
      slides: b.n,
      language: b.lang,
      style: b.design,
      imagery: "mixed",
      notes: b.notesOn,
      audience: "University students",
      withSources: b.refs > 0,
      premium: false,
      hybrid: true,
      webImages: !!b.webImages,
    };
    p.coverInfo = {
      presenter: student,
      institution: [b.university, b.course, b.professor]
        .filter(Boolean)
        .join(" · "),
      date: new Date().toLocaleDateString(),
    };
    p.style = { ...DEFAULT_STYLE };
  } else {
    p.ro = {
      topic: b.title,
      path: "research",
      pages: b.n,
      language: b.lang,
      sourceMode: b.refs ? "scientific" : "none",
      minRefs: b.refs,
      citationStyle: b.citation,
      recentYears: 10,
      level: "Undergraduate",
      extras: ["abstract", "tables", "diagrams"],
      instructions: notes,
      assignment: /assignment|اسايمنت/i.test(notes),
      ...(b.headings.length ? { requiredHeadings: b.headings } : {}),
    };
    p.docFormat = {
      ...DEFAULT_FORMAT,
      toc: b.n >= 6,
      referencesPage: !!b.refs && b.n >= 6,
    };
    p.docStyle = {
      ...DEFAULT_DOC_STYLE,
      size: b.n < 6 ? "compact" : "normal",
      theme: b.design === "bold" ? "modern" : b.design,
    };
  }
  p.messages = [
    {
      id: crypto.randomUUID(),
      at: p.createdAt,
      role: "user",
      content:
        b.title +
        " · " +
        b.n +
        (b.kind === "deck" ? " شرائح" : " صفحات") +
        " · " +
        b.lang +
        " · " +
        b.output,
    },
  ];
  return p;
}
export function Setup({
  b,
  set,
  launch,
  cancel,
  advanced,
}: {
  b: Brief;
  set: (b: Brief) => void;
  launch: () => void;
  cancel: () => void;
  advanced: () => void;
}) {
  const deck = b.kind === "deck",
    step = b.step;
  const patch = (x: Partial<Brief>) => set({ ...b, ...x });
  const err = issue(b);
  const fields = {
    student: "اسم الطالب",
    id: "الرقم الجامعي",
    university: "الجامعة",
    course: "المادة",
    professor: "اسم الدكتور",
  };
  const plan = b.headings.length
    ? b.headings
    : deck
      ? ["افتتاحية", "الفكرة الأساسية", "أمثلة وتطبيقات", "ملخص"]
      : ["مقدمة", "المحاور الأساسية", "مناقشة", "خاتمة"];
  return (
    <div className="ag-setup">
      {step === 0 && (
        <>
          <b>تفاصيل {deck ? "العرض" : "البحث"}</b>
          {b.summary && <span>{b.summary}</span>}
          <label>
            العنوان
            <input
              dir="auto"
              maxLength={400}
              value={b.title}
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <div>
            <label>
              {deck ? "عدد الشرائح" : "عدد الصفحات"}
              <input
                type="number"
                value={b.n || ""}
                onChange={(e) => patch({ n: +e.target.value })}
              />
            </label>
            <label>
              اللغة
              <select
                value={b.lang}
                onChange={(e) =>
                  patch({ lang: e.target.value as Brief["lang"] })
                }
              >
                <option>English</option>
                <option value="Arabic">عربي</option>
              </select>
            </label>
          </div>
          <label>
            تعليمات إضافية
            <textarea
              rows={2}
              dir="auto"
              value={b.notes}
              onChange={(e) => patch({ notes: e.target.value })}
            />
          </label>
          {b.content && (
            <details>
              <summary>راجع النص المستخرج من الملف</summary>
              <textarea
                rows={6}
                dir="auto"
                value={b.content}
                onChange={(e) => patch({ content: e.target.value })}
              />
            </details>
          )}
        </>
      )}
      {step === 1 && (
        <>
          <b>تحب أكتب إيه على الغلاف؟</b>
          <small>كل البيانات اختيارية. سيب أي خانة مش محتاجها فاضية.</small>
          {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
            <label key={k}>
              {fields[k]}
              <input
                dir="auto"
                maxLength={100}
                value={b[k]}
                onChange={(e) => patch({ [k]: e.target.value })}
              />
            </label>
          ))}
        </>
      )}
      {step === 2 && (
        <>
          <b>تحب تستلمه بأي شكل؟</b>
          {!deck && b.n < 6 && (
            <small>
              للبحث القصير هنستخدم تنسيق مضغوط بدون فهرس. العدد النهائي بيعتمد
              على حجم المحتوى.
            </small>
          )}
          <label>
            الصيغة
            <select
              value={b.output}
              onChange={(e) =>
                patch({ output: e.target.value as Brief["output"] })
              }
            >
              <option value="pdf">PDF</option>
              <option value={deck ? "pptx" : "word"}>
                {deck ? "PowerPoint" : "Word"}
              </option>
              <option value="both">الاتنين</option>
            </select>
          </label>
          <label>
            التصميم
            <select
              value={b.design}
              onChange={(e) =>
                patch({ design: e.target.value as Brief["design"] })
              }
            >
              <option value="modern">عصري</option>
              <option value="academic">أكاديمي</option>
              <option value="clinical">طبي</option>
              {deck && <option value="bold">ألوان قوية</option>}
            </select>
          </label>
          {deck ? (
            <>
              <button
                aria-pressed={b.notesOn}
                onClick={() => patch({ notesOn: !b.notesOn })}
              >
                ملاحظات المتحدث · {b.notesOn ? "مفعلة" : "متوقفة"}
              </button>
              <label><input type="checkbox" checked={!!b.webImages} onChange={e=>patch({webImages:e.target.checked})}/> صور إضافية من Wikimedia</label>
              <small>الصور المدمجة تلقائية. تفعيل البحث يرسل كلمات من عناوين الشرائح لمكتبة الصور.</small>
              <button onClick={() => patch({ refs: b.refs ? 0 : 8 })}>
                البحث عن مصادر علمية · {b.refs ? "مفعّل" : "متوقف"}
              </button>
            </>
          ) : (
            <>
              <label>
                الحد الأدنى للمراجع (0 بدون مراجع)
                <input
                  type="number"
                  min="0"
                  max="40"
                  value={b.refs}
                  onChange={(e) => patch({ refs: +e.target.value })}
                />
              </label>
              {!!b.refs && (
                <label>
                  التوثيق
                  <select
                    value={b.citation}
                    onChange={(e) =>
                      patch({ citation: e.target.value as Brief["citation"] })
                    }
                  >
                    {["APA", "Vancouver", "Harvard"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                العناوين الإلزامية، كل عنوان في سطر
                <textarea
                  value={b.headings.join("\n")}
                  onChange={(e) =>
                    patch({
                      headings: e.target.value
                        ? e.target.value.split("\n")
                        : [],
                    })
                  }
                />
              </label>
            </>
          )}
        </>
      )}
      {step === 3 && (
        <>
          <b dir="auto">{b.title}</b>
          <span>
            {b.n} {deck ? "شرائح" : "صفحات"} · {b.lang} ·{" "}
            {b.output === "both"
              ? deck
                ? "PPTX + PDF"
                : "Word + PDF"
              : b.output.toUpperCase()}{" "}
            · {b.design}
          </span>
          <span>
            {Object.keys(fields)
              .map((k) => b[k as keyof typeof fields])
              .filter(Boolean)
              .join(" · ") || "بدون بيانات شخصية"}
          </span>
          <span>
            {b.refs
              ? deck
                ? "بحث علمي"
                : b.refs + " مراجع على الأقل · " + b.citation
              : "بدون بحث عن مراجع"}
          </span>
          <b>{b.headings.length ? "العناوين المطلوبة" : "خطة مبدئية"}</b>
          <span>{plan.join(" ← ")}</span>
          {b.notes && (
            <details>
              <summary>التعليمات</summary>
              {b.notes}
            </details>
          )}
        </>
      )}
      {err && <small role="alert">{err}</small>}
      <button
        className="ag-primary"
        disabled={!!err}
        onClick={() => (step === 3 ? launch() : patch({ step: step + 1 }))}
      >
        {step === 3
          ? deck
            ? "ابدأ العرض"
            : "ابدأ البحث"
          : step === 1 &&
              !Object.keys(fields).some((k) => b[k as keyof typeof fields])
            ? "تخطي بيانات الغلاف"
            : "التالي"}
      </button>
      <div className="ag-nav">
        {step > 0 && (
          <button onClick={() => patch({ step: step - 1 })}>السابق</button>
        )}
        <button onClick={cancel}>إلغاء</button>
        {step === 0 && <button onClick={advanced}>إعدادات متقدمة</button>}
      </div>
    </div>
  );
}
export function Delivery({
  p,
  open,
  stop,
  deck,
  close,
  review,
}: {
  p: V6Project;
  open: () => void;
  stop: () => void;
  deck: () => void;
  close: () => void;
  review:(message:string)=>void;
}) {
  const [status, report] = useState(""),
    [busy, setBusy] = useState(false);
  const slides = p.kind === "deck";
  const formats = slides ? ["pptx", "deck_pdf"] : ["word", "premium_pdf"];
  const items =
    p.delivery === "both" ? formats : [formats[p.delivery === "pdf" ? 1 : 0]];
  const parts = slides
    ? p.slides?.map((s) => s.plan.title + " " + s.plan.content)
    : p.sections?.map((s) => s?.paragraphs.map((x) => x.text).join(" ") || "");
  return (
    <div className="ag-setup">
      <b dir="auto">{p.title}</b>
      {p.status === "working" ? (
        <>
          <div className="ag-working" role="status">
            <progress
              aria-label="تقدم المشروع"
              max={slides ? p.dk?.slides : p.outline?.length || 1}
              value={
                (slides
                  ? p.slides?.filter((s) => s.status === "done").length
                  : p.sections?.filter(Boolean).length) || undefined
              }
            />
            <span>{p.progress || "بجهّز المشروع…"}</span>
            {slides && p.slides?.length ? (
              <small>
                اكتمل {p.slides.filter((s) => s.status === "done").length} من{" "}
                {p.slides.length} شرائح
              </small>
            ) : p.outline?.length ? (
              <small>
                اكتمل {p.sections?.filter(Boolean).length || 0} من{" "}
                {p.outline.length} أقسام
              </small>
            ) : null}
          </div>
          <button onClick={stop}>إيقاف</button>
        </>
      ) : p.status === "error" ? (
        <span>{p.lastError || "التنفيذ اتوقف. افتح المشروع لاستكماله."}</span>
      ) : (
        <>
          <span style={{whiteSpace:"pre-line"}}>
            {p.messages.at(-1)?.content.slice(0, 3000).replace(/\*\*/g, "")}
          </span>
          {slides && <small>الصور المضافة على الشرائح · {p.slides?.filter(s=>s.html.includes("data:image/")).length} من {p.slides?.length}
          {p.slides?.some(s=>s.visualReview==="needs-image") && <> · راجع صور الشرائح {p.slides.flatMap((s,i)=>s.visualReview==="needs-image"?[i+1]:[]).join("، ")}</>}</small>}
          <details>
            <summary>فحص مبدئي قبل التنزيل</summary>
            {[inspect(parts || [], p), ...researchReview(p)].join("\n")}
          </details>
          {slides&&<button disabled={busy} onClick={()=>review("راجع الشرائح")}>راجع الشرائح</button>}
          {slides && p.slides?.some(s=>!s.custom && s.data && s.data.items.map(x=>x.text).join(" ").split(/\s+/).length>65) && <button disabled={busy} onClick={()=>review("اختصر الشرائح الكثيفة")}>اختصر الشرائح الكثيفة</button>}
          {(slides?[...items,"editable"]:items).map((k) => (
            <button
              key={k}
              className="ag-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  report(await exportFile(p, k, report));
                } catch (e) {
                  report((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {FILE_LABELS[k]}
            </button>
          ))}
          {status && <small>{status}</small>}
          {!slides && <button onClick={deck}>حوّله لعرض تقديمي</button>}
          <small>اكتب تعديلك هنا أو افتح المشروع للمعاينة.</small>
        </>
      )}
      <button onClick={open}>افتح المشروع</button>
      {p.status !== "working" && <button onClick={close}>مهمة تانية</button>}
    </div>
  );
}
