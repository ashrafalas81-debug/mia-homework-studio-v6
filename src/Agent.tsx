import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "./store";
import {
  digits,
  local,
  operation,
  decision,
  type Decision,
  type Task,
} from "../shared/agent";
import { download, pdfWork } from "./files";
import { readFile } from "./v6/readFile";
import { formats, outputs, convert, type Format } from "./convert/formats";
import { ref, type Source } from "../shared/model";
import { inspect, ops, Coach } from "./Extras";
import { DEFAULT_FORMAT } from "./v6/docDesign";
import { DEFAULT_STYLE } from "./v6/templates";
import type { Kind, V6Project } from "./v6/types";
import "./agent.css";
const Editor = lazy(() => import("./edit/FileEditor"));
const names: Record<Task, string> = {
  research: "بحث أو Assignment",
  deck: "عرض تقديمي",
  edit: "تعديل ملف",
  convert: "تحويل ملف",
  pdf: "صفحات PDF",
  scan: "قراءة النص",
  refs: "مراجع",
  coach: "تدريب على العرض",
  quality: "فحص سريع",
  review: "راجع شغلي",
  lab: "تقرير معمل",
  clarify: "خيارات تانية",
};
type Entry = { me?: boolean; text: string; body?: ReactNode };
type Choice = [string, () => void];
type Pending = {
  task: Task;
  request: string;
  op?: Decision["operation"];
  target?: Format;
  draft?: string;
  incomplete?: boolean;
  source?: File;
  arg?: string;
};
const ext = (f: File) => f.name.split(".").pop()!.toLowerCase();
const starter: Task[] = ["research", "deck", "convert", "edit", "review"];
const image = (f: File) =>
  /^image\//.test(f.type) || /^(jpg|jpeg|png|webp|heic)$/.test(ext(f));
function Citations({ items }: { items: Source[] }) {
  const [style, set] = useState<"APA" | "Vancouver" | "Harvard">("APA");
  return (
    <div>
      <select
        aria-label="تنسيق المراجع"
        value={style}
        onChange={(e) => set(e.target.value as typeof style)}
      >
        {["APA", "Vancouver", "Harvard"].map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      {items.map((s) => (
        <details key={s.id}>
          <summary dir="auto">{ref(s, style)}</summary>
          <p dir="auto">{s.abstract}</p>
          {/^https?:\/\//i.test(s.url) && (
            <a href={s.url} target="_blank" rel="noreferrer">
              افتح المصدر
            </a>
          )}
        </details>
      ))}
      <button
        onClick={() =>
          download(
            new Blob([items.map((s) => ref(s, style)).join("\n\n")]),
            "References.txt",
          )
        }
      >
        تنزيل المراجع ↓
      </button>
    </div>
  );
}
function Setup({
  kind,
  request,
  content,
  launch,
  advanced,
}: {
  kind: "deck" | "research";
  request: string;
  content: string;
  launch: (
    title: string,
    n: number,
    lang: "Arabic" | "English",
    notes: string,
  ) => void;
  advanced: (
    title: string,
    n: number,
    lang: "Arabic" | "English",
    notes: string,
  ) => void;
}) {
  const deck = kind === "deck";
  const [title, setTitle] = useState(
    (
      digits(request)
        .split(/\s+(?:عن|about|on)\s+/i)
        .pop() || ""
    )
      .replace(/\d+\s*(?:صفح\S*|شريح\S*|شرائح|شرايح|سلايد\S*|slides?|pages?)/gi, "")
      .trim()
      .slice(0, 400),
  );
  const [n, setN] = useState(
    Number(
      digits(request).match(
        /(\d+)\s*(?:صفح|شريح|شرائح|سلايد|شرايح|slides?|pages?)/i,
      )?.[1],
    ) || (deck ? 12 : 8),
  );
  const [lang, setLang] = useState<"Arabic" | "English">(
    /عربي|arabic/i.test(request) ? "Arabic" : "English",
  );
  const [notes, setNotes] = useState(
    [request, content].filter(Boolean).join("\n"),
  );
  const max = deck ? 60000 : 30000;
  const last = useRef(request);
  useEffect(() => {
    if (last.current === request) return;
    const follow = request.slice(last.current.length).trim();
    last.current = request;
    setNotes((old) => old + "\n" + follow);
    const count = digits(follow).match(
      /(\d+)\s*(?:صفح|شريح|شرائح|سلايد|شرايح|slides?|pages?)/i,
    );
    if (count) setN(+count[1]);
    if (/عربي|arabic/i.test(follow)) setLang("Arabic");
    if (/انجليزي|إنجليزي|english/i.test(follow)) setLang("English");
    if (!title) setTitle(follow.slice(0, 400));
  }, [request]);
  return (
    <div className="ag-setup">
      <label>
        العنوان
        <input
          dir="auto"
          placeholder="اكتب عنوان الموضوع"
          maxLength={400}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <div>
        <label>
          {deck ? "الشرائح" : "الصفحات"}
          <input
            type="number"
            min={deck ? 4 : 1}
            max={deck ? 50 : 40}
            value={n || ""}
            onChange={(e) => setN(+e.target.value)}
          />
        </label>
        <label>
          اللغة
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value as typeof lang)}
          >
            <option>English</option>
            <option value="Arabic">عربي</option>
          </select>
        </label>
      </div>
      <label>
        {deck ? "المحتوى والتعليمات" : "تعليمات الدكتور"}
        <textarea
          rows={3}
          dir="auto"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <small>
        {deck
          ? "تصميم حديث · ملاحظات للمتحدث"
          : "مراجع علمية · APA · مستوى جامعي"}
      </small>
      {notes.length > max && <small>اختصر النص إلى {max} حرف.</small>}
      <button
        className="ag-primary"
        disabled={
          title.trim().length < 2 ||
          !Number.isInteger(n) ||
          n < (deck ? 4 : 1) ||
          n > (deck ? 50 : 40) ||
          notes.length > max
        }
        onClick={() => launch(title.trim(), n, lang, notes)}
      >
        ابدأ {deck ? "العرض" : "البحث"}
      </button>
      <button onClick={() => advanced(title, n, lang, notes)}>
        إعدادات متقدمة
      </button>
    </div>
  );
}
export type Seed = {
  kind: Kind;
  title: string;
  n?: number;
  lang?: "Arabic" | "English";
  notes: string;
};
export default function Agent({
  go,
  start,
  create,
  advanced,
}: {
  advanced: (seed: Seed | File) => void;
  go: (path: string) => void;
  start: (p: V6Project) => void;
  create: (kind: Kind, title: string) => V6Project;
}) {
  const [log, setLog] = useState<Entry[]>([]);
  const [text, write] = useState("");
  const [files, attach] = useState<File[]>([]);
  const [menu, toggle] = useState(false);
  const [busy, progress] = useState("");
  const [choices, suggest] = useState<Choice[]>([]);
  const [pending, wait] = useState<Pending>();
  const [editor, edit] = useState<{ file: File; request: string }>();
  const [setup, configure] = useState<{
    kind: "deck" | "research";
    request: string;
    content: string;
  }>();
  const [more, expand] = useState(false);
  const control = useRef<AbortController | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const camera = useRef<HTMLInputElement>(null),
    photos = useRef<HTMLInputElement>(null),
    picker = useRef<HTMLInputElement>(null);
  const partial = useRef(new WeakSet<File>());
  const cache = useRef(new WeakMap<File, string>());
  const say = (text: string, body?: ReactNode, me = false) =>
    setLog((old) => [...old, { text, body, me }]);
  useEffect(() => {
    const el = panel.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log, choices, busy, setup, editor, more]);
  useEffect(() => () => control.current?.abort(), []);
  function reset() {
    if (control.current) return;
    setLog([]);
    attach([]);
    write("");
    toggle(false);
    wait(undefined);
    suggest([]);
    configure(undefined);
    expand(false);
    cache.current = new WeakMap();
  }
  function options(list: Task[]): Choice[] {
    return list.map((t) => [names[t], () => submit(t)]);
  }
  function recommend(fs: File[]): Task[] {
    if (!fs.length) return starter;
    if (fs.every(image)) return ["scan", "pdf", "research", "deck"];
    if (fs.length > 1) return ["pdf", "review", "research"];
    return ext(fs[0]) === "pptx"
      ? ["coach", "edit", "convert", "quality"]
      : ext(fs[0]) === "pdf"
        ? ["edit", "convert", "pdf", "review", "scan"]
        : ["edit", "convert", "review", "deck"];
  }
  function add(list: File[]) {
    toggle(false);
    const fs = [...files, ...list];
    if (!list.length) return;
    if (fs.length > 12 || fs.reduce((n, f) => n + f.size, 0) > 60 * 1024 ** 2) {
      say("اختار لحد 12 ملف بإجمالي 60 ميجا.");
      return;
    }
    attach(fs);
    configure(undefined);
    if (pending) {
      suggest([]);
      if (pending.op === "merge" && fs.length < 2) {
        say("ضيف الملف التاني عشان أدمجهم.");
        return;
      }
      if (text.trim() || (pending.task === "review" && pending.draft)) {
        void submit(undefined, fs);
        return;
      }
      if (pending.request || pending.task !== "edit") {
        void submit(undefined, fs);
        return;
      }
      say("اكتب التعديلات هنا أو افتح المحرر للمعاينة.");
      suggest([["فتح المحرر", () => submit("edit", fs, undefined, "")]]);
      return;
    }
    suggest([]);
    say("وصلني " + list.map((f) => f.name).join("، ") + ". تحب نعمل إيه؟");
  }
  function result(blob: Blob, name: string, detail: string) {
    const file = new File([blob], name, { type: blob.type });
    attach([file]);
    say(
      detail,
      <button className="ag-primary" onClick={() => download(file, name)}>
        تنزيل {name} ↓
      </button>,
    );
  }
  async function submit(
    chosen?: Task,
    fs = files,
    extra?: Partial<Pending>,
    message = text.trim(),
  ) {
    if (control.current) return;
    const prev = chosen ? undefined : pending;
    if (!chosen && !message && !prev && fs.length) {
      toggle(false);
      say("الملف جاهز. اختار خطوة أو اكتب المطلوب.");
      suggest([]);
      return;
    }
    if (
      setup &&
      !chosen &&
      message &&
      (!local(message) || local(message) === setup.kind)
    ) {
      say(message, undefined, true);
      write("");
      configure({
        ...setup,
        request: [setup.request, message].filter(Boolean).join("\n"),
      });
      say("أضفت رسالتك للتعليمات. راجع الإعدادات قبل البدء.");
      return;
    }
    const prompt = [prev?.request, message].filter(Boolean).join("\n");
    const ctl = new AbortController();
    control.current = ctl;
    const signal = ctl.signal;
    toggle(false);
    expand(false);
    suggest([]);
    configure(undefined);
    wait(undefined);
    write("");
    if (message || chosen)
      say(
        [chosen ? names[chosen] : "", message].filter(Boolean).join(" · "),
        undefined,
        true,
      );
    progress("بجهّز طلبك…");
    const ask = (p: Pending, q: string, actions: Choice[] = []) => {
      wait(p);
      say(q);
      suggest(actions);
    };
    async function read(f: File) {
      const hit = cache.current.get(f);
      if (hit) return hit;
      const r = await readFile(f, progress, signal);
      signal.throwIfAborted();
      if (r.warnings.length) partial.current.add(f);
      if (r.warnings.length) say(r.warnings.join("\n"));
      cache.current.set(f, r.text);
      return r.text;
    }
    async function all() {
      const values = [];
      for (const f of fs) values.push(await read(f));
      return values.join("\n\n");
    }
    try {
      let task = chosen || prev?.task || local(prompt);
      let route: Decision | undefined;
      if (
        !task &&
        prompt &&
        fs.length &&
        /^(pdf|word|pptx?|وورد|ورد|بوربوينت)$/i.test(prompt)
      )
        task = "convert";
      if (!task && prompt) {
        if (
          /^(مرحبا|هاي|اهلا|أهلا|hi|hello|السلام عليكم)[ !.]*$/i.test(prompt)
        ) {
          say("أهلًا! ارفع ملف أو اكتب المطلوب، وأنا هساعدك خطوة بخطوة.");
          return;
        }
        route = decision.parse(
          await api(
            "v6/agent",
            {
              message: prompt.slice(0, 4000),
              context: log.slice(-4).map((l) => l.text.slice(0, 300)),
              extensions: fs.map((f) => ext(f).slice(0, 10)),
            },
            signal,
          ),
        );
        task = route.task;
      }
      if (!task || task === "clarify") {
        say(route?.question || "اختار الخطوة اللي محتاجها.");
        return;
      }
      const p: Pending = { task, ...prev, ...extra, request: prompt };
      const file = fs[0];
      if (task === "lab") {
        advanced({
          kind: "lab",
          title: prompt.slice(0, 400),
          notes: await all(),
        });
        return;
      }
      if (task === "research" || task === "deck") {
        if (!prompt && !file) {
          ask(
            p,
            task === "deck"
              ? "العرض عن إيه؟ اكتب الموضوع وعدد الشرائح أو ارفع المادة."
              : "اكتب موضوع البحث أو صوّر تعليمات الدكتور من زر +.",
          );
          return;
        }
        const content = await all();
        configure({ kind: task, request: route?.topic || prompt, content });
        say("راجع التفاصيل قبل ما أبدأ. تقدر تغيّر العنوان والعدد واللغة.");
        return;
      }
      if (task === "refs") {
        const query = (
          route?.topic ||
          prompt.replace(
            /^(?:هات|عايز|ابحث عن|محتاج)?\s*(?:مراجع|مصادر|references?|sources?)\s*(?:عن|لـ|for|on)?\s*/i,
            "",
          )
        ).trim();
        if (query.length < 2 && !file) {
          ask(
            { ...p, request: "" },
            "عن أي موضوع؟ اكتب كلمات البحث، ويفضل بالإنجليزي.",
          );
          return;
        }
        const q =
          query ||
          (await read(file)).split("\n").find((l) => l.trim().length > 5) ||
          "";
        const r = await api(
          "v6/sources",
          {
            queries: [q.slice(0, 200)],
            mode: /عام|crossref/i.test(prompt) ? "general" : "scientific",
            want: 8,
            recentYears: 0,
          },
          signal,
        );
        say(
          "لقيت " + r.sources.length + " مراجع من " + r.via,
          <Citations items={r.sources} />,
        );
        return;
      }
      if (task === "review" && prev?.draft) {
        const instructions = fs.length ? await all() : message;
        if (instructions.trim().length < 3 || instructions.length > 6500) {
          ask(prev, "اكتب التعليمات في حدود 3 إلى 6500 حرف.");
          attach([]);
          return;
        }
        const r = await api(
          "v6/assignment/review",
          {
            instructions,
            draft: prev.draft,
            incomplete:
              !!prev.incomplete || fs.some((f) => partial.current.has(f)),
          },
          signal,
        );
        say(
          "دي نتيجة المقارنة",
          <div>
            {r.items.map((x: any, i: number) => (
              <details key={i}>
                <summary>
                  {
                    (
                      {
                        met: "متحقق",
                        partial: "جزئي",
                        missing: "ناقص",
                        uncertain: "غير مؤكد",
                      } as Record<string, string>
                    )[x.status]
                  }{" "}
                  · {x.requirement}
                </summary>
                {[x.location, x.evidence, x.suggestion].join("\n")}
              </details>
            ))}
          </div>,
        );
        attach(prev.source ? [prev.source] : []);
        return;
      }
      if (!file && !(task === "quality" && message.length > 30)) {
        ask(
          {
            ...p,
            request: prompt,
            op: extra?.op || operation(prompt) || route?.operation,
            target: route?.target || undefined,
          },
          task === "review"
            ? "ارفع مسودتك الأول، وبعدها هطلب تعليمات الدكتور."
            : task === "edit"
              ? "ارفع الملف واكتب التعديلات المطلوبة."
              : task === "scan"
                ? "صوّر الورقة أو اختار سكرين شوت من الصور."
                : "ارفع الملف من زر + عشان نكمّل.",
          [
            ...(task === "edit"
              ? [["استكمال آخر تعديل", () => go("/edit")] as Choice]
              : []),
            ["اختيار ملف", () => picker.current?.click()],
            ["الكاميرا", () => camera.current?.click()],
            ["الصور", () => photos.current?.click()],
          ],
        );
        return;
      }
      if (fs.length > 1 && ["convert", "edit", "coach"].includes(task)) {
        say("اختار ملف واحد للمهمة دي. احذف الباقي من شريط المرفقات.");
        return;
      }
      if (task === "edit") {
        edit({
          file,
          request: /^(تعديل ملف|عدل ملفي|عدّل ملفي|تعديل|edit)$/i.test(prompt)
            ? ""
            : prompt,
        });
        return;
      }
      if (task === "review") {
        const draft = await read(file);
        if (draft.length < 10 || draft.length > 32000)
          throw Error("المسودة لازم تكون بين 10 و32000 حرف.");
        attach(fs.slice(1));
        ask(
          {
            task,
            request: "",
            draft,
            source: file,
            incomplete: partial.current.has(file),
          },
          fs.length > 1
            ? "اعتبرت أول ملف مسودة. اضغط إرسال لمقارنتها بباقي المرفقات كتعليمات."
            : "قرأت المسودة. اكتب شروط الدكتور هنا أو ارفع صورة التعليمات.",
          [
            [
              "فحص بدون تعليمات",
              () => {
                attach([file]);
                void submit("quality", [file]);
              },
            ],
          ],
        );
        return;
      }
      if (task === "scan" || task === "quality" || task === "coach") {
        const body = file ? await all() : message;
        const parts = body
          .split(/\[(?:Slide|Page)\s+\d+\]|\n\s*\n/i)
          .filter((s) => s.trim());
        if (task === "quality") {
          say(
            inspect(parts) +
              "\nفحص نصي مبدئي، راجع التنسيق والمعلومات قبل التسليم.",
          );
          return;
        }
        if (task === "coach") {
          if (!parts.length) throw Error("محتاج شرائح فيها نص مقروء.");
          say(
            "نتدرّب على " + parts.length + " أجزاء.",
            <div className="ag-setup">
              <Coach parts={parts} notes={[]} />
            </div>,
          );
          return;
        }
        const scan = new File([body], "Scan.txt", { type: "text/plain" });
        cache.current.set(scan, body);
        const hints = body
          .split(/\n/)
          .filter((l) =>
            /deadline|due date|references?|pages?|words?|slides?|تسليم|مراجع|صفحات|كلم[ةا]|شرائح|شريحة/i.test(
              l,
            ),
          )
          .slice(0, 4);
        say(
          "استخرجت " + body.trim().split(/\s+/).length + " كلمة.",
          <div>
            {hints.length > 0 && (
              <details open>
                <summary>متطلبات محتملة</summary>
                {hints.map((h, i) => (
                  <p dir="auto" key={i}>
                    {h.slice(0, 180)}
                  </p>
                ))}
              </details>
            )}
            <details>
              <summary>عرض النص</summary>
              <p dir="auto">{body}</p>
            </details>
            <button onClick={() => download(scan, scan.name)}>
              تنزيل النص
            </button>
            <button
              onClick={() =>
                navigator.clipboard
                  ?.writeText(body)
                  .then(() => say("تم نسخ النص."))
                  .catch(() => say("حدد النص وانسخه يدويًا."))
              }
            >
              نسخ
            </button>
            <button
              onClick={() => {
                attach([scan]);
                suggest([]);
                say("النص جاهز كملف للتعديل أو التحويل.");
              }}
            >
              استخدم النص كملف
            </button>
          </div>,
        );
        suggest(
          (["research", "deck", "quality"] as Task[]).map((t) => [
            names[t],
            () => submit(t, fs, undefined, ""),
          ]),
        );
        return;
      }
      if (task === "convert" && !image(file)) {
        const allowed = outputs[ext(file)] || [];
        const target =
          extra?.target ||
          prev?.target ||
          route?.target ||
          (/^(pdf|بي دي اف)$/i.test(message)
            ? ext(file) === "pptx"
              ? "pdf-original"
              : "pdf"
            : /^(word|وورد|ورد)$/i.test(message)
              ? "word-text"
              : /^(pptx?|powerpoint|بوربوينت)$/i.test(message)
                ? "pptx"
                : /(?:إلى|الى|ل|to|→)\s*(?:pdf|بي دي اف)/i.test(prompt)
                  ? ext(file) === "pptx"
                    ? "pdf-original"
                    : "pdf"
                  : /(?:إلى|الى|ل|to|→)\s*(?:word|ورد|وورد)/i.test(prompt)
                    ? "word-text"
                    : /(?:إلى|الى|ل|to|→)\s*(?:ppt|powerpoint|بوربوينت)/i.test(
                          prompt,
                        )
                      ? "pptx"
                      : undefined);
        if (!allowed.length) throw Error("الصيغة دي مش مدعومة للتحويل.");
        if (!target || !allowed.includes(target)) {
          ask({ task, request: "" }, "عايز تستلم الملف بإيه؟", [
            ...allowed.map((f): Choice => [
              formats[f][0],
              () => submit("convert", fs, { target: f }, ""),
            ]),
            ["إعدادات التحويل", () => advanced(file)],
          ]);
          return;
        }
        const out = await convert({
          file,
          text: "",
          format: target,
          first: 1,
          palette: "university",
          signal,
          progress,
        });
        result(out.blob, out.name, out.detail);
        return;
      }
      if (
        task === "convert" &&
        image(file) &&
        !/(?:pdf|بي دي اف)/i.test(prompt)
      ) {
        ask(
          { task: "pdf", request: "" },
          "أقدر أجمع الصور في PDF أو أستخرج النص عشان تعدّله وتحوله لـ Word.",
          [
            ["صور إلى PDF", () => submit("pdf", fs, { op: "images" }, "")],
            ["استخراج النص", () => submit("scan", fs, undefined, "")],
          ],
        );
        return;
      }
      const op =
        extra?.op ||
        prev?.op ||
        route?.operation ||
        operation(prompt) ||
        (fs.every(image) ? "images" : "");
      if (!op) {
        ask(
          { task: "pdf", request: "" },
          "تحب أعمل إيه في صفحات الملف؟",
          (Object.keys(ops) as (keyof typeof ops)[])
            .filter((k) => k !== "images")
            .map((k) => [ops[k], () => submit("pdf", fs, { op: k }, "")]),
        );
        return;
      }
      if (op === "merge" && fs.length < 2) {
        ask(
          { task: "pdf", request: "دمج", op },
          "ضيف ملف PDF تاني. الدمج بنفس ترتيب المرفقات.",
        );
        return;
      }
      if (op !== "images" && fs.some((f) => ext(f) !== "pdf"))
        throw Error("العملية دي محتاجة ملفات PDF.");
      if (fs.length > 1 && !["merge", "images"].includes(op))
        throw Error("اختار ملف واحد فقط.");
      const arg =
        extra?.arg ||
        route?.argument ||
        (op === "watermark"
          ? prev?.op
            ? message
            : ""
          : digits(prompt).match(/\d+(?:\s*[-,]\s*\d+)*/)?.[0]) ||
        "";
      if (["extract", "remove", "reorder", "watermark"].includes(op) && !arg) {
        ask(
          { task: "pdf", request: "", op },
          op === "watermark"
            ? "اكتب العلامة المائية بحروف إنجليزية."
            : "اكتب أرقام الصفحات بالترتيب، مثل 1-3,5",
        );
        return;
      }
      const blob = await pdfWork(fs, op, arg, arg, progress);
      signal.throwIfAborted();
      result(blob, op + ".pdf", "جهزت نسخة PDF جديدة · " + ops[op]);
    } catch (e) {
      say(
        signal.aborted
          ? "وقفت التنفيذ."
          : (e as Error).message || "حصلت مشكلة. حاول تاني.",
      );
      if (!signal.aborted) {
        write(message);
        wait(prev);
      }
    } finally {
      control.current = null;
      progress("");
    }
  }
  function launch(
    title: string,
    n: number,
    language: "Arabic" | "English",
    notes: string,
  ) {
    if (!setup) return;
    const p = create(setup.kind, title);
    if (setup.kind === "deck") {
      p.dk = {
        topic: title,
        content: notes,
        slides: n,
        language,
        style: "modern",
        imagery: "mixed",
        notes: true,
        audience: "University students",
        withSources: !setup.content,
        premium: false,
        hybrid: true,
      };
      p.coverInfo = {
        presenter: "",
        institution: "",
        date: new Date().toLocaleDateString(),
      };
      p.style = { ...DEFAULT_STYLE };
    } else {
      p.ro = {
        path: "research",
        topic: title,
        pages: n,
        language,
        sourceMode: "scientific",
        level: "Undergraduate",
        citationStyle: "APA",
        minRefs: 10,
        recentYears: 10,
        extras: ["abstract", "tables", "diagrams"],
        instructions: notes,
        assignment: /assignment|اسايمنت/i.test(notes),
      };
      p.coverImage = null;
      p.docFormat = { ...DEFAULT_FORMAT, referencesPage: true };
    }
    p.messages = [
      {
        id: crypto.randomUUID(),
        role: "user",
        at: p.createdAt,
        content: notes.slice(0, 1000) || title,
      },
    ];
    configure(undefined);
    say(
      "بدأت مشروع " + title,
      <button onClick={() => go("/projects/" + p.id)}>افتح المشروع</button>,
    );
    start(p);
  }
  if (editor)
    return (
      <Suspense fallback={<p>بفتح الملف…</p>}>
        <Editor
          seed={editor}
          back={(f) => {
            if (f) attach([f]);
            edit(undefined);
            say("رجعنا للشات. تقدر تكمّل على النسخة الحالية.");
          }}
        />
      </Suspense>
    );
  const actions = choices.length ? choices : options(recommend(files));
  const empty = !log.length;
  return (
    <main className="ag" dir="rtl">
      <header>
        <button onClick={() => go("/files")}>ملفاتي</button>
        <b dir="ltr">My Homework</b>
        <button disabled={!!busy} onClick={reset} aria-label="محادثة جديدة">
          ＋ جديد
        </button>
      </header>
      <div className="ag-scroll" ref={panel}>
        <div className={"ag-stream" + (empty ? " ag-empty" : "")}>
          {empty && (
            <section>
              <div className="ag-logo">
                M<span>✦</span>
              </div>
              <h1>هنشتغل على إيه؟</h1>
              <p>اكتب المطلوب أو ابعت صورة تعليمات الدكتور.</p>
            </section>
          )}
          {log.map((m, i) => (
            <div key={i} className={m.me ? "ag-me" : "ag-reply"}>
              <div dir="auto">{m.text}</div>
              {m.body}
            </div>
          ))}
          {busy ? (
            <div role="status">
              {busy}{" "}
              <button onClick={() => control.current?.abort()}>إيقاف</button>
            </div>
          ) : setup ? (
            <Setup
              {...setup}
              launch={launch}
              advanced={(title, n, lang, notes) =>
                advanced({ kind: setup.kind, title, n, lang, notes })
              }
            />
          ) : (
            <div className="ag-chips">
              {actions.map(([label, fn]) => (
                <button key={label} onClick={fn}>
                  {label}
                </button>
              ))}
              {!choices.length && !pending && (
                <button onClick={() => expand(!more)}>
                  {more ? "أقل" : "المزيد ⋯"}
                </button>
              )}
              {more &&
                !choices.length &&
                options(
                  (
                    [
                      "scan",
                      "pdf",
                      "refs",
                      "quality",
                      "coach",
                      "lab",
                      ...starter,
                    ] as Task[]
                  ).filter((t) => !recommend(files).includes(t)),
                ).map(([l, f]) => (
                  <button key={l} onClick={f}>
                    {l}
                  </button>
                ))}
              {pending && (
                <button
                  onClick={() => {
                    wait(undefined);
                    suggest([]);
                    say("اختار خطوة تانية.");
                  }}
                >
                  تغيير المهمة
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <footer>
        {files.length > 0 && (
          <div className="ag-files">
            {files.map((f, i) => (
              <span key={i}>
                <bdi>{f.name}</bdi>
                {i > 0 && (
                  <button
                    disabled={!!busy}
                    aria-label="تقديم الملف"
                    onClick={() => {
                      const a = files.slice();
                      a.splice(i - 1, 0, ...a.splice(i, 1));
                      attach(a);
                      suggest([]);
                    }}
                  >
                    ↑
                  </button>
                )}
                <button
                  disabled={!!busy}
                  aria-label="إزالة الملف"
                  onClick={() => {
                    attach(files.filter((_, j) => i !== j));
                    suggest([]);
                    configure(undefined);
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {menu && (
          <div className="ag-menu">
            <button onClick={() => camera.current?.click()}>الكاميرا</button>
            <button onClick={() => photos.current?.click()}>
              الصور ولقطات الشاشة
            </button>
            <button onClick={() => picker.current?.click()}>ملفات</button>
          </div>
        )}
        <input
          hidden
          ref={camera}
          type="file"
          capture="environment"
          accept="image/*"
          onChange={(e) => {
            add(Array.from(e.target.files || []));
            e.target.value = "";
          }}
        />
        <input
          hidden
          ref={photos}
          type="file"
          multiple
          accept="image/*"
          onChange={(e) => {
            add(Array.from(e.target.files || []));
            e.target.value = "";
          }}
        />
        <input
          hidden
          ref={picker}
          type="file"
          multiple
          accept=".pdf,.docx,.pptx,.txt,.md,image/*"
          onChange={(e) => {
            add(Array.from(e.target.files || []));
            e.target.value = "";
          }}
        />
        <div className="ag-box">
          <button
            disabled={!!busy}
            aria-label="إرفاق"
            aria-expanded={menu}
            onClick={() => toggle(!menu)}
          >
            {menu ? "×" : "+"}
          </button>
          <textarea
            dir="auto"
            aria-label="رسالتك"
            rows={1}
            placeholder={pending ? "اكتب ردك…" : "اكتب طلبك هنا…"}
            value={text}
            onPaste={(e) => {
              if (!busy && e.clipboardData.files.length) {
                e.preventDefault();
                add(Array.from(e.clipboardData.files));
              }
            }}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                if (text.trim() || files.length) void submit();
              }
            }}
          />
          <button
            className="ag-primary"
            aria-label="إرسال"
            disabled={!!busy || (!text.trim() && !files.length)}
            onClick={() => submit()}
          >
            ↑
          </button>
        </div>
        <small>Medical Intelligence Academy</small>
      </footer>
    </main>
  );
}
