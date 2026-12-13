import type { ToolContext } from "./tools";
import { useState } from "react";
import { download } from "../files";
import { ref, type Source } from "../../shared/model";
import { api } from "../store";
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

export async function references({
  route,
  prompt,
  file,
  ask,
  read,
  signal,
  say,
  task,
}: ToolContext) {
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
        { task, request: "" },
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
}
