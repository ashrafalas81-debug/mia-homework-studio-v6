import type { Proposal } from "../../shared/fileEdit";
import { readDocument, type DocumentData } from "./workspace";
import { renderPage, suggestStyle, drawLayer, applyPdf } from "./pdf";

export async function applyBatch(
  original: DocumentData,
  plans: Proposal[],
  signal: AbortSignal,
  progress: (s: string) => void,
) {
  // Keep original coordinates stable across insertions and group boundaries.
  const sorted = [...plans].sort(
    (a, b) =>
      b.unit - a.unit ||
      b.paragraph - a.paragraph ||
      Number(b.action === "replace") - Number(a.action === "replace"),
  );
  let file = original.file;
  for (const [i, p] of sorted.entries()) {
    signal.throwIfAborted();
    progress("تعديل " + (i + 1) + " من " + plans.length);
    const d = i ? await readDocument(file, signal, progress) : original;
    try {
      let blob: Blob;
      if (d.pdf) {
        const page = await renderPage(d.pdf, p.unit);
        const style =
          p.action === "page"
            ? { top: 10, size: 16, color: "#122e49" }
            : suggestStyle(page);
        const layer = drawLayer(page, p, style);
        if (!layer.fits)
          throw Error("النص أكبر من المساحة المتاحة. جرّب التعديل منفردًا.");
        blob = await applyPdf(file, p, page, layer.canvas);
      } else {
        if (
          (p.action === "replace" || d.format !== "pptx") &&
          d.units[p.unit - 1]?.[p.paragraph - 1] === undefined
        )
          throw Error("رقم الفقرة غير موجود.");
        blob = await d.office!.apply(p, {
          top: 65,
          size: 16,
          color: "#122e49",
        });
      }
      file = new File([blob], file.name, { type: file.type || blob.type });
    } finally {
      if (i) await d.pdf?.close();
    }
  }
  signal.throwIfAborted();
  return file;
}
