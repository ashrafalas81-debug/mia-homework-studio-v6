import {
  begin,
  revise,
  issue,
  intake,
  extraction,
  type Brief,
  type Extracted,
} from "../shared/intake";
import { Setup, Delivery, applyBrief, draftKey } from "./agent/Project";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { api } from "./store";
import { local, decision, type Decision, type Task } from "../shared/agent";
import { download } from "./files";
import { readFile, toJpeg } from "./v6/readFile";
import type { Kind, V6Project } from "./v6/types";
import "./agent.css";
const Editor = lazy(() => import("./edit/FileEditor"));
import {
  names,
  image,
  ext,
  starter,
  type Pending,
  type Entry,
  type Choice,
  type ToolContext,
} from "./agent/tools";
import { references } from "./agent/references";
import { review } from "./agent/review";
import { scan } from "./agent/scan";
import { transform } from "./agent/transform";
export type Seed = {
  kind: Kind;
  title: string;
  n?: number;
  lang?: "Arabic" | "English";
  notes: string;
};

type Offer = {
  kind: Kind;
  title: string;
  pages: number;
  slides: number;
  language: "Arabic" | "English";
  references: number;
};

const offerLabel = (o: Offer) =>
  [
    o.kind === "deck" ? "عرض PowerPoint" : o.kind === "lab" ? "تقرير معمل" : "ملف بحث",
    o.kind === "deck" ? (o.slides || 10) + " شرائح" : o.kind === "research" ? (o.pages || 4) + " صفحات" : "",
    o.language === "Arabic" ? "عربي" : "English",
    o.references ? o.references + " مرجع" : "بدون مراجع",
  ]
    .filter(Boolean)
    .join(" · ");

function ChatOffer({
  offer,
  onLaunch,
}: {
  offer: Offer;
  onLaunch: (o: Offer, edited?: boolean) => string;
}) {
  const isDeck = offer.kind === "deck";
  const initialCount = isDeck ? offer.slides : offer.pages;
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(offer.title);
  const [count, setCount] = useState(initialCount ? String(initialCount) : "");
  const [language, setLanguage] = useState<"Arabic" | "English">(offer.language);
  const [references, setReferences] = useState(String(offer.references));
  const [error, setError] = useState("");

  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const titleId = `${baseId}-title`;
  const countId = `${baseId}-count`;
  const langId = `${baseId}-lang`;
  const refsId = `${baseId}-refs`;
  const errId = `${baseId}-err`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      titleRef.current?.focus();
    } else if (wasOpen.current) {
      triggerRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  function resetDraft() {
    setTitle(offer.title);
    setCount(initialCount ? String(initialCount) : "");
    setLanguage(offer.language);
    setReferences(String(offer.references));
  }

  function handleDirect() {
    const err = onLaunch(offer, false);
    if (err) {
      resetDraft();
      setError(err);
      setOpen(true);
    }
  }

  function handleToggle() {
    if (open) {
      resetDraft();
      setError("");
      setOpen(false);
    } else {
      resetDraft();
      setError("");
      setOpen(true);
    }
  }

  function handleCancel() {
    resetDraft();
    setError("");
    setOpen(false);
  }

  function handleApply(e: FormEvent) {
    e.preventDefault();
    const rawCount = count.trim();
    let parsedCount = 0;
    if (rawCount !== "") {
      parsedCount = Number(rawCount);
      if (!Number.isInteger(parsedCount) || parsedCount < (isDeck ? 4 : 1) || parsedCount > (isDeck ? 50 : 40)) {
        setError(
          isDeck
            ? "اختار من 4 إلى 50 شريحة."
            : "اختار من 1 إلى 40 صفحة."
        );
        return;
      }
    }
    const rawRefs = references.trim();
    const parsedRefs = rawRefs === "" ? 0 : Number(rawRefs);
    const next: Offer = {
      ...offer,
      title: title.trim(),
      pages: isDeck ? offer.pages : parsedCount,
      slides: isDeck ? parsedCount : offer.slides,
      language,
      references: parsedRefs,
    };
    const err = onLaunch(next, true);
    if (err) {
      setError(err);
      return;
    }
    setError("");
    setOpen(false);
  }

  return (
    <div className="ag-offer">
      <div className="ag-offer-bar">
        <button
          type="button"
          className="ag-primary"
          disabled={open}
          onClick={handleDirect}
        >
          اعمله ملف
        </button>
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={handleToggle}
        >
          أعدّل التفاصيل الأول
        </button>
        <small>{offerLabel(offer)}</small>
      </div>
      {open && (
        <form
          id={panelId}
          className="ag-offer-edit"
          onSubmit={handleApply}
          noValidate
          aria-label="تعديل تفاصيل الملف"
        >
          <div className="ag-offer-field ag-offer-full">
            <label htmlFor={titleId}>العنوان</label>
            <input
              ref={titleRef}
              id={titleId}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errId : undefined}
            />
          </div>
          <div className="ag-offer-field">
            <label htmlFor={countId}>{isDeck ? "عدد الشرائح" : "عدد الصفحات"}</label>
            <input
              id={countId}
              type="number"
              inputMode="numeric"
              min={isDeck ? 4 : 1}
              max={isDeck ? 50 : 40}
              placeholder={String(isDeck ? 10 : 4)}
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </div>
          <div className="ag-offer-field">
            <label htmlFor={langId}>اللغة</label>
            <select
              id={langId}
              value={language}
              onChange={(e) => setLanguage(e.target.value as "Arabic" | "English")}
            >
              <option value="Arabic">عربي</option>
              <option value="English">English</option>
            </select>
          </div>
          <div className="ag-offer-field">
            <label htmlFor={refsId}>المراجع</label>
            <input
              id={refsId}
              type="number"
              inputMode="numeric"
              min={0}
              max={40}
              value={references}
              onChange={(e) => setReferences(e.target.value)}
            />
          </div>
          {error && (
            <p id={errId} className="ag-offer-err" role="alert">
              {error}
            </p>
          )}
          <div className="ag-offer-actions">
            <button type="submit" className="ag-primary">
              تطبيق وابدأ
            </button>
            <button type="button" onClick={handleCancel}>
              إلغاء
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function Agent({
  go,
  start,
  create,
  projects,
  stop,
  change,
  advanced,
}: {
  advanced: (seed: Seed | File) => void;
  go: (path: string) => void;
  start: (p: V6Project) => void;
  projects: Map<string, V6Project>;
  stop: (id: string) => void;
  change: (id: string, t: string) => void;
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
  const [setup, configure] = useState<Brief | undefined>(() => {
    try {
      return intake.parse(
        JSON.parse(sessionStorage.getItem(draftKey) || "null"),
      );
    } catch {
      return undefined;
    }
  });
  const [active, select] = useState(() => {
    try {
      return sessionStorage.getItem("mia:lastAgent") || "";
    } catch {
      return "";
    }
  });
  const project = projects.get(active);
  useEffect(() => {
    try {
      if (setup) sessionStorage.setItem(draftKey, JSON.stringify(setup));
      else sessionStorage.removeItem(draftKey);
    } catch {}
  }, [setup]);
  useEffect(() => {
    try {
      sessionStorage.setItem("mia:lastAgent", active);
    } catch {}
  }, [active]);
  const [focus, focusOn] = useState<Task>();
  const [more, expand] = useState(false);
  const [topicHint, setTopicHint] = useState(false);
  const control = useRef<AbortController | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);

  const camera = useRef<HTMLInputElement>(null),
    photos = useRef<HTMLInputElement>(null),
    picker = useRef<HTMLInputElement>(null);
  const partial = useRef(new WeakSet<File>());
  const cache = useRef(new WeakMap<File, string>());
  /** The home conversation, kept so follow-up questions keep their context. */
  const thread = useRef<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const say = (text: string, body?: ReactNode, me = false) =>
    setLog((old) => [...old, { text, body, me }]);
  useEffect(() => {
    const el = panel.current;
    if (el) el.scrollTop = 0;
  }, [log, choices, setup?.step, editor, active, project?.status]);
  useEffect(() => () => control.current?.abort(), []);
  function reset() {
    if (control.current) return;
    thread.current = [];
    select("");
    focusOn(undefined);
    setLog([]);
    attach([]);
    write("");
    toggle(false);
    wait(undefined);
    suggest([]);
    configure(undefined);
    expand(false);
    setTopicHint(false);
    cache.current = new WeakMap();
  }
  function options(list: Task[]): Choice[] {
    return list.map((t) => [names[t], () => submit(t)]);
  }
  function recommend(fs: File[]): Task[] {
    if (!fs.length) return starter;
    if (fs.every(image)) return ["scan", "convert", "pdf", "research", "deck"];
    if (fs.length > 1) return ["pdf", "review", "research"];
    return ext(fs[0]) === "pptx"
      ? ["coach", "edit", "convert", "quality"]
      : ext(fs[0]) === "pdf"
        ? ["edit", "convert", "pdf", "review", "scan"]
        : ["edit", "convert", "review", "deck"];
  }
  /* ── Chat first: answer the question, then offer the file ── */
  async function converse(message: string, attachedImage?: File) {
    if (control.current) return;
    const ctl = new AbortController();
    control.current = ctl;
    say(message, undefined, true);
    write('');
    toggle(false);
    suggest([]);
    focusOn(undefined);
    progress(attachedImage ? 'بقرأ الصورة وبفكر…' : 'بفكر…');
    try {
      let imageData: string | undefined;
      if (attachedImage) {
        const jpeg = await toJpeg(attachedImage);
        ctl.signal.throwIfAborted();
        if (!jpeg || jpeg.length > 1_800_000) {
          say('حجم الصورة كبير جداً على المحادثة السريعة. جرّب صورة أصغر أو أوضح.');
          return;
        }
        imageData = jpeg;
      }
      const history = [...thread.current, { role: 'user' as const, content: message }].slice(-12);
      const payload = imageData ? { messages: history, image: imageData } : { messages: history };
      const r = await api('v6/chat', payload, ctl.signal);
      ctl.signal.throwIfAborted();
      const reply = String(r.reply || '')
        .replace(/\*\*/g, '')
        .trim();
      thread.current = [...history, { role: 'assistant' as const, content: reply }].slice(-12);
      const offer: Offer | undefined =
        r.offer && r.offer !== 'none'
          ? {
              kind: r.offer as Kind,
              title: String(r.title || '').trim(),
              pages: Number(r.pages) || 0,
              slides: Number(r.slides) || 0,
              language: r.language === 'English' ? 'English' : 'Arabic',
              references: Number(r.references) || 0,
            }
          : undefined;
      say(
        reply || 'قولّي أكتر عن اللي محتاجه.',
        offer ? <ChatOffer offer={offer} onLaunch={launchOffer} /> : undefined,
      );
      if (Array.isArray(r.followUps) && r.followUps.length)
        suggest(
          r.followUps
            .slice(0, 3)
            .map((t: string) => [
              t,
              () => void submit(undefined, undefined, undefined, t),
            ] as Choice),
        );
    } catch (e) {
      if (!ctl.signal.aborted)
        say((e as Error).message || 'مش قادر أرد دلوقتي. جرّب تاني.');
    } finally {
      control.current = null;
      progress('');
    }
  }
  /** Turns the offer into a brief the generator can run as-is. */
  function briefFor(o: Offer, edited = false): Brief {
    const request = thread.current
      .filter((m) => m.role === 'user')
      .map((m) => m.content)
      .join('\n');
    const b = begin(o.kind === 'deck' ? 'deck' : 'research', request || o.title, '');
    if (edited || o.title) b.title = o.title;
    const count = o.kind === 'deck' ? o.slides : o.pages;
    if (count || Number.isNaN(count)) b.n = count;
    b.lang = o.language;
    b.refs = o.references;
    b.output = o.kind === 'deck' ? 'pptx' : 'pdf';
    return b;
  }
  function launchOffer(o: Offer, edited = false): string {
    if (control.current) return 'استنى شوية لحد ما المهمة الحالية تخلص.';
    const b = briefFor(o, edited);
    const err = issue(b);
    if (err) return err;
    const p = applyBrief(create(o.kind === 'lab' ? 'lab' : b.kind, b.title.trim()), b);
    if (o.kind === 'lab' && p.ro) p.ro.path = 'lab';
    configure(undefined);
    attach([]);
    select(p.id);
    say('بدأت ' + (b.kind === 'deck' ? 'العرض' : 'الملف') + ': ' + b.title);
    start(p);
    return '';
  }

  function add(list: File[]) {
    toggle(false);
    const fs = [...files, ...list];
    if (!list.length) return;
    if (fs.length > 12 || fs.reduce((n, f) => n + f.size, 0) > 60 * 1024 ** 2) {
      say("اختار لحد 12 ملف بإجمالي 60 ميجا.");
      return;
    }
    if (setup) {
      const job = new AbortController();
      control.current = job;
      progress("بقرأ المرفقات…");
      void (async () => {
        try {
          const chunks = [];
          for (const f of list) {
            const r = await readFile(f, progress, job.signal);
            chunks.push(r.text);
            if (r.warnings.length) say(r.warnings.join(" "));
          }
          job.signal.throwIfAborted();
          configure({
            ...setup,
            content: [setup.content, ...chunks].filter(Boolean).join("\n"),
            step: 0,
          });
          say("أضفت النص للتعليمات. راجعه قبل البدء.");
        } catch (e) {
          say((e as Error).message);
        } finally {
          control.current = null;
          progress("");
        }
      })();
      return;
    }
    select("");
    if (!pending) {
      focusOn(undefined);
      setLog([]);
    }
    attach(fs);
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
    if (message.length > 4000) {
      if(!project && !setup && !fs.length && message.length<=800000 && message.split(/\s+/).length<=100000){
        const source=new File([message],"My-Notes.txt",{type:"text/plain"});
        const task=chosen||pending?.task;
        if(!task || ["research","deck","convert","review","quality","lab","coach"].includes(task)){
          write("");
          attach([source]);
          if(task)return void submit(chosen,[source],extra,"");
          setLog([]);
          suggest([]);
          focusOn(undefined);
          say("حفظت النص كمرفق في المحادثة · "+message.split(/\s+/).length+" كلمة. اختار تحويل الملفات للحفاظ على النص أو اختار مهمة.");
          return;
        }
      }
      say("حد الرسالة 4000 حرف. للنص الطويل استخدم Generate File أو ارفع ملف ضمن حدود المهمة.");
      return;
    }
    const prev = chosen ? undefined : pending;
    if (!chosen && !message && !prev && fs.length) {
      toggle(false);
      say("الملف جاهز. اختار خطوة أو اكتب المطلوب.");
      suggest([]);
      return;
    }
    // Chat first: plain text or a single attached photo on the normal home path is a conversation.
    if (!chosen && !prev && !project && !setup && !focus && message) {
      if (!fs.length) {
        void converse(message);
        return;
      }
      if (fs.length === 1 && image(fs[0])) {
        void converse(message, fs[0]);
        return;
      }
      if (fs.some(image)) {
        say("المحادثة بالصور تدعم صورة واحدة فقط في كل رسالة. أبقِ صورة واحدة فقط أو اختار أداة من القائمة.");
        return;
      }
    }
    if (project && !chosen && message) {
      if (project.status === "working") {
        say("استنى اكتمال الخطوة الحالية أو اضغط إيقاف.");
        return;
      }
      if (
        project.kind !== "deck" &&
        /حول.*عرض|اعمل.*عرض|powerpoint/i.test(message)
      ) {
        write("");
        fromResearch(project);
        return;
      }
      say(message, undefined, true);
      write("");
      change(project.id, message);
      return;
    }
    if (setup && !chosen && message) {
      setLog([]);
      say(message, undefined, true);
      write("");
      if (/^(إلغاء|الغاء|cancel)$/i.test(message)) {
        leave();
        return;
      }
      if (
        /^(التالي|تمام|تخطي|ابدأ|ابدأ التنفيذ|ابدأ البحث|ابدأ العرض|start)$/i.test(
          message.trim(),
        )
      ) {
        if (issue(setup)) {
          say(issue(setup));
          return;
        }
        if (setup.step === 3) launch();
        else configure({ ...setup, step: setup.step + 1 });
      } else configure(revise(setup, message));
      return;
    }
    setLog([]);
    focusOn(chosen || prev?.task || local(message));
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
        route = decision.parse(
          await api(
            "v6/agent",
            {
              message: prompt.slice(0, 4000),
              context: log
                .filter((l) => !l.me)
                .slice(-4)
                .map((l) => l.text.slice(0, 300)),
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
      focusOn(task);
      const p: Pending = { task, ...prev, ...extra, request: prompt };
      const file = fs[0];
      if (
        task === "pdf" &&
        file &&
        /دمج|merge/i.test(prompt) &&
        fs.length === 1
      ) {
        ask(
          { task, request: prompt, op: "merge" },
          "ضيف ملف تاني. الدمج بنفس ترتيب المرفقات.",
        );
        return;
      }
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
        let x: Extracted | undefined;
        if (content || prompt.length > 110) {
          progress("بستخرج المطلوب من التعليمات…");
          try {
            const text = [content.slice(0, 7000), prompt.slice(-1800)]
              .join("\n")
              .replace(
                /^.*(?:student id|student name|اسم الطالب|الرقم الجامعي).*$/gim,
                "",
              );
            x = extraction.parse(
              await api("v6/agent/brief", { kind: task, text }, signal),
            );
          } catch {
            signal.throwIfAborted();
            say("التحليل الذكي ما اكتملش. راجع الإعدادات المستخرجة محليًا.");
          }
        }
        const brief = begin(task, prompt, content, x);
        if (route?.topic) brief.title = route.topic.slice(0, 400);
        if (!brief.title && content) {
          const heading = content
            .split(/\r?\n/)
            .map((t) => t.trim())
            .find(
              (t) =>
                t.length > 3 &&
                t.length < 100 &&
                !/^(?:\[|student|name|id|اسم|جامعة)/i.test(t),
            );
          if (heading) brief.title = heading;
        }
        configure(brief);
        attach([]);

        return;
      }

      const tool: ToolContext = {
        task,
        file,
        fs,
        prompt,
        message,
        signal,
        route,
        prev,
        extra,
        say,
        ask,
        submit,
        read,
        all,
        progress,
        attach,
        suggest,
        cache,
        partial,
        advanced,
        result,
        edit,
      };
      if (task === "refs") return await references(tool);
      if (task === "review" && prev?.draft) return await review(tool);
      if (!file && !(task === "quality" && message.length > 30)) {
        ask(
          {
            ...p,
            request: prompt,
            op: extra?.op || route?.operation,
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
      if (fs.length > 1 && ["convert", "edit", "coach"].includes(task) && !(task==="convert" && fs.every(image))) {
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

      if (task === "review") return await review(tool);
      if (["scan", "quality", "coach"].includes(task)) return await scan(tool);
      return await transform(tool);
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
  function fromResearch(p: V6Project) {
    const content =
      p.sections
        ?.map((s) =>
          s
            ? [
                s.heading,
                ...s.paragraphs.map((x) => x.text),
                ...s.tables.map((t) =>
                  t.rows.map((row) => row.join(" | ")).join("\n"),
                ),
              ].join("\n")
            : "",
        )
        .join("\n\n") || "";
    if (!content) {
      say("البحث لسه مفيهوش محتوى جاهز.");
      return;
    }
    select("");
    configure({
      ...begin("deck", ""),
      title: p.title,
      content,
      lang: p.ro?.language || "English",
      student: p.cover.student,
      university: p.cover.university,
      professor: p.cover.professor,
      course: p.cover.course,
      refs: 0,
    });
  }
  function launch() {
    if (!setup || issue(setup)) return;
    const p = applyBrief(create(setup.kind, setup.title.trim()), setup);
    configure(undefined);
    attach([]);
    select(p.id);
    say("بدأت مشروع " + p.title);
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
  const current = setup?.kind || project?.kind || pending?.task || focus;
  const isolated = !!current || !!busy;
  function leave(keep = false) {
    if (control.current) return;
    const saved = files;
    reset();
    if (keep && saved.length) {
      attach(saved);
      say("اختار المهمة التالية للملف.");
    }
  }
  const actions = choices.length
    ? choices
    : isolated
      ? []
      : options(recommend(files));
  const previous = () =>
    setup && setup.step > 0
      ? configure({ ...setup, step: setup.step - 1 })
      : leave(!project);
  // A project has its own workspace view. Everywhere else the conversation stays
  // on screen, including while a reply is being written.
  const shown = project
    ? []
    : setup
      ? log.filter((m) => !m.me).slice(-2)
      : log;
  const working = project?.status === "working";
  const steps = ["المطلوب", "الغلاف", "التنسيق", "المراجعة"];

  const empty = !log.length && !isolated && !files.length;
  return (
    <main className={"ag" + (isolated ? " ag-focus" : "")} dir="rtl">
      <header>
        {isolated ? (
          <>
            <button aria-label="رجوع" disabled={!!busy} onClick={previous}>
              → رجوع
            </button>
            <b>{current ? names[current] : "تنفيذ الطلب"}</b>
            <button disabled={!!busy} onClick={reset}>
              الرئيسية
            </button>
          </>
        ) : (
          <>
            <button onClick={() => go("/files")}>ملفاتي</button>
            <b dir="ltr">My Homework</b>
            <button disabled={!!busy} onClick={reset} aria-label="محادثة جديدة">
              ＋ جديد
            </button>
          </>
        )}
      </header>
      <div className="ag-scroll" ref={panel}>
        <div className={"ag-stream" + (empty ? " ag-empty" : "")}>
          {empty && (
            <section>
              <div className="ag-logo">
                M<span>✦</span>
              </div>
              <h1>اسألني أي حاجة</h1>
              <p>سؤال في المنهج، أو ملف مذاكرة أو بحث أو عرض — اكتب اللي محتاجه.</p>
            </section>
          )}
          {setup && !busy && (
            <ol className="ag-steps" aria-label="مراحل المهمة">
              {steps.map((s, i) => (
                <li
                  key={s}
                  aria-current={i === setup.step ? "step" : undefined}
                  className={i < setup.step ? "done" : ""}
                >
                  <span>{i < setup.step ? "✓" : i + 1}</span>
                  {s}
                </li>
              ))}
            </ol>
          )}
          {shown.map((m, i) => (
            <div key={i} className={m.me ? "ag-me" : "ag-reply"}>
              <div dir="auto">{m.text}</div>
              {m.body}
            </div>
          ))}
          {busy ? (
            <div role="status" className="ag-working">
              <progress aria-label="جارٍ التنفيذ" />
              {busy}{" "}
              <button onClick={() => control.current?.abort()}>إيقاف</button>
            </div>
          ) : setup ? (
            <Setup
              b={setup}
              set={(b) => {
                setLog([]);
                configure(b);
              }}
              launch={launch}
              cancel={() => leave()}
              advanced={() =>
                advanced({
                  kind: setup.kind,
                  title: setup.title,
                  n: setup.n,
                  lang: setup.lang,
                  notes: [setup.notes, setup.content]
                    .filter(Boolean)
                    .join("\n"),
                })
              }
            />
          ) : project ? (
            <Delivery
              key={project.id}
              p={project}
              open={() => go("/projects/" + project.id)}
              stop={() => stop(project.id)}
              review={(message)=>change(project.id,message)}
              close={() => leave()}
              deck={() => fromResearch(project)}
            />
          ) : (
            <div className="ag-chips">
              {empty && (
                <>
                  <button
                    onClick={() => {
                      setTopicHint(true);
                      composer.current?.focus();
                    }}
                  >
                    أنشئ ملف من موضوع
                  </button>
                  <button onClick={() => go("/generate")}>ملف من نص طويل</button>
                </>
              )}
              {actions.map(([label, fn]) => (
                <button key={label} onClick={fn}>
                  {label}
                </button>
              ))}
              {!isolated && !choices.length && !pending && (
                <button onClick={() => expand(!more)}>
                  {more ? "أقل" : "المزيد ⋯"}
                </button>
              )}
              {more &&
                !isolated &&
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
              {isolated && !pending && !choices.length && files.length > 0 && (
                <button onClick={() => leave(true)}>
                  استخدم الملف في مهمة تانية
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <footer hidden={working || !!busy}>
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
        {menu && !project && (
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
            hidden={!!project}
            aria-label="إرفاق"
            aria-expanded={menu}
            onClick={() => toggle(!menu)}
          >
            {menu ? "×" : "+"}
          </button>
          <textarea
            ref={composer}
            dir="auto"
            aria-label="رسالتك"
            rows={1}
            placeholder={
              project
                ? "اطلب تعديل على المشروع…"
                : pending || setup
                  ? "اكتب ردك…"
                  : empty && topicHint
                    ? "اكتب الموضوع ونوع الملف (مثلاً: بحث أو عرض عن…)"
                    : "اكتب سؤالك أو طلبك…"
            }
            value={text}
            onPaste={(e) => {
              if (!project && !busy && e.clipboardData.files.length) {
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
        {!isolated && <small>Medical Intelligence Academy</small>}
      </footer>
    </main>
  );
}
