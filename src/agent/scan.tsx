import type { ToolContext } from "./tools";
import { download } from "../files";
import { inspect, Coach } from "../Extras";
import { names } from "./tools";
import type { Task } from "../../shared/agent";

export async function scan({
  task,
  file,
  all,
  message,
  say,
  cache,
  attach,
  suggest,
  submit,
  fs,
}: ToolContext) {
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
        <button onClick={() => download(scan, scan.name)}>تنزيل النص</button>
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
}
