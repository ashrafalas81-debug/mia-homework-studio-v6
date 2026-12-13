import { it, expect } from "vitest";
import { local, operation, digits } from "../shared/agent";
import { app } from "../server/app";
it.each([
  ["راجع شغلي", "review"],
  ["مراجع عن الكتف", "refs"],
  ["ابحث عن مصادر عن العلاج الطبيعي", "refs"],
  ["اعمل بحث عن القلب مع مراجع", "research"],
  ["اعمل لي عرض عن الحركة", "deck"],
  ["حوّل ملف PDF إلى Word", "convert"],
  ["اقرأ السكرين شوت", "scan"],
  ["استخرج الصفحة ٣", "pdf"],
  ["عدّل الفقرة الأخيرة", "edit"],
  ["دربني على العرض", "coach"],
  ["افحص الجودة", "quality"],
  ["حول المحاضرة لعرض ١٥ شريحة", "deck"],
])("routes %s", (text, task) => expect(local(text)).toBe(task));
it("handles Arabic page ranges", () => {
  expect(digits("٣-٥،٢")).toBe("3-5,2");
  expect(operation("استخرج الصفحة ٣")).toBe("extract");
});
it("limits agent requests and returns a clarification for unknown intents", async () => {
  const ask = (message: string) =>
    app.request(
      "/api/v6/agent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, context: [], extensions: [] }),
      },
      { ALLOW_LOCAL_MODE: "true", MIA_MOCK_AI: "true" } as any,
    );
  expect((await ask("x".repeat(4001))).ok).toBe(false);
  expect(await (await ask("Can you help?")).json()).toMatchObject({
    task: "clarify",
  });
});
