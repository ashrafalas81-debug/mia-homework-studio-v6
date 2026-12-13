import { it, expect } from "vitest";
import { begin, revise, issue, intake } from "../shared/intake";
import { app } from "../server/app";
it("remembers the student without adding cover answers to the content", () => {
  let b = begin(
    "research",
    "بحث عن Anatomy ٤ صفحات باللغة العربية، ٦ مراجع APA",
  );
  b = revise(b, "اسمي Aly Rady، ID 00123، جامعة MTI، الدكتور Ashraf");
  expect(b).toMatchObject({
    id: "00123",
    student: "Aly Rady",
    university: "MTI",
    professor: "Ashraf",
    n: 4,
    refs: 6,
    lang: "Arabic",
    title: "Anatomy",
  });
  expect(b.notes).not.toContain("Aly");
  expect(intake.parse(JSON.parse(JSON.stringify(b)))).toEqual(b);
});
it("keeps explicit choices on a follow-up", () => {
  const b = revise(
    begin("deck", "عرض عن Knee ١٥ شرائح"),
    "خليه ٢٠ شريحة، عربي و PDF",
  );
  expect(b).toMatchObject({
    n: 20,
    lang: "Arabic",
    output: "pdf",
    title: "Knee",
  });
  expect(issue(revise(b, "120 slides"))).toBeTruthy();
});
it("prefers the explicit request over the scanned sheet", () => {
  const b = begin(
    "research",
    "خليه 8 صفحات",
    "10 pages, 4 references, Vancouver",
    {
      count: 10,
      title: "Shoulder",
      lang: "English",
      citation: "Vancouver",
      references: 4,
      output: "word",
      headings: ["Intro", "Discussion"],
      summary: "brief",
    },
  );
  expect(b).toMatchObject({
    title: "Shoulder",
    n: 8,
    citation: "Vancouver",
    refs: 4,
    output: "word",
  });
  expect(issue(b)).toBe("");
});
it("validates the brief API payload", async () => {
  const run = (text: string) =>
    app.request(
      "/api/v6/agent/brief",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "deck", text }),
      },
      { ALLOW_LOCAL_MODE: "true", MIA_MOCK_AI: "true" } as any,
    );
  expect((await run("test")).status).toBe(200);
  expect((await run("x".repeat(9001))).ok).toBe(false);
});
it("does not interpret the number of references as the page count", () => {
  const b = revise(
    begin("research", "بحث عن Physiology 8 صفحات"),
    "بدون مراجع",
  );
  expect(b.refs).toBe(0);
  expect(b.n).toBe(8);
  expect(revise({ ...b, step: 1 }, "Mona Ali").student).toBe("Mona Ali");
});
