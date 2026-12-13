import type { ToolContext } from "./tools";
import { api } from "../store";

export async function review({
  task,
  prev,
  fs,
  all,
  message,
  ask,
  attach,
  partial,
  signal,
  say,
  read,
  file,
  submit,
  edit,
  suggest,
}: ToolContext) {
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
        incomplete: !!prev.incomplete || fs.some((f) => partial.current.has(f)),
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
    const fixes = r.items
      .filter((x: { status: string }) => x.status !== "met")
      .map(
        (x: { requirement: string; suggestion: string }) =>
          x.requirement + " " + x.suggestion,
      );
    if (prev.source && fixes.length) {
      const original = prev.source;
      say("فيه نقاط محتاجة مراجعة. تقدر تعاين التعديلات قبل تطبيقها.");
      suggest([
        [
          "اقترح إصلاح النواقص",
          () =>
            edit({
              file: original,
              request: (
                "اقترح تعديلات مدعومة بمحتوى الملف فقط دون اختلاق بيانات أو مراجع. " +
                fixes.join("\n")
              ).slice(0, 4000),
            }),
        ],
      ]);
    }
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
}
