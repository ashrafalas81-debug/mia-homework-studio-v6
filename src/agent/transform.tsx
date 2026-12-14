import type { ToolContext } from "./tools";
import { formats, outputs, convert } from "../convert/formats";
import { pdfWork } from "../files";
import { ops } from "../Extras";
import { operation, digits } from "../../shared/agent";
import { ext, image, type Choice } from "./tools";

export async function transform({
  task,
  file,
  extra,
  prev,
  route,
  message,
  prompt,
  ask,
  submit,
  fs,
  advanced,
  signal,
  progress,
  result,
}: ToolContext) {
  if (task === "convert" && !image(file)) {
    const allowed = outputs[ext(file)] || [];
    const target =
      extra?.target ||
      prev?.target ||
      (/\bpng\b/i.test(prompt) ? "png" : /\bjpe?g\b/i.test(prompt) ? "jpg" : undefined) ||
      (route?.target === "pdf" && ext(file)==="pptx" ? "pdf-original" : route?.target) ||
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
    const range = digits(prompt).match(
      /(?:pages?|الصفحات|صفحات|من)\s*(\d+)\s*(?:-|إلى|الى|ل|to)\s*(\d+)/i,
    );
    const out = await convert({
      file,
      text: "",
      format: target,
      first: range ? +range[1] : 1,
      last: range ? +range[2] : undefined,
      palette: "university",
      signal,
      progress,
    });
    result(out.blob, out.name, out.detail);
    return;
  }
  if (task === "convert" && image(file)) {
    if (!fs.every(image)) throw Error("اختار صور بس للتحويل مع بعض.");
    const destination = extra?.target || route?.target ||
      (/powerpoint|pptx?|بوربوينت|باور بوينت/i.test(prompt) ? "pptx" :
       /word|وورد|ورد/i.test(prompt) ? "word-image" : /pdf|بي دي اف/i.test(prompt) ? "pdf" : "");
    if(destination === "pptx" || destination === "word-text" || destination === "word-image"){
      const blob = await pdfWork(fs,"images","","",progress);
      const out = await convert({file:new File([blob],"Images.pdf",{type:"application/pdf"}),
        format:destination==="pptx"?"pptx":"word-image",text:"",first:1,palette:"university",signal,progress});
      result(out.blob,out.name,out.detail);
      return;
    }
    if(destination==="pdf"){
      const blob=await pdfWork(fs,"images","","",progress);
      result(blob,"Images.pdf",fs.length+" صور");
      return;
    }
    ask(
      { task: "convert", request: "" },
      "تحب كل صورة في صفحة أو شريحة، ولا تستخرج النص؟",
      [
        ["صور إلى PDF", () => submit("pdf", fs, { op: "images" }, "")],
        ["صور إلى Word", () => submit("convert",fs,{target:"word-image"},"")],
        ["صور إلى PowerPoint", () => submit("convert",fs,{target:"pptx"},"")],
        ["استخراج النص", () => submit("scan", fs, undefined, "")],
      ],
    );
    return;
  }
  const op =
    extra?.op ||
    prev?.op ||
    route?.operation ||
    operation(
      prompt.split(
        /\s+(?:ثم|وبعدين|وبعدها|and then|then|و(?=رقم|دور|استخرج|احذف|رتب))\s*/i,
      )[0],
    ) ||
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
  let blob = await pdfWork(fs, op, arg, arg, progress);
  const follow = digits(prompt)
    .split(
      /\s+(?:ثم|وبعدين|وبعدها|and then|then|و(?=رقم|دور|استخرج|احذف|رتب))\s*/i,
    )
    .slice(1);
  const applied: string[] = [op];
  for (const step of follow) {
    signal.throwIfAborted();
    const next = operation(step);
    if (!next || next === "merge" || next === "images")
      throw Error("قسّم الطلب إلى خطوات أوضح. الملف الأصلي محفوظ.");
    const param =
      next === "watermark"
        ? step.split(/["“”]/)[1] || ""
        : step.match(/\d+(?:\s*[-,]\s*\d+)*/)?.[0] || "";
    blob = await pdfWork(
      [new File([blob], "step.pdf", { type: "application/pdf" })],
      next,
      param,
      param,
      progress,
    );
    applied.push(next);
  }
  signal.throwIfAborted();
  result(
    blob,
    op + ".pdf",
    "جهزت نسخة PDF جديدة · " +
      applied.map((k) => ops[k as keyof typeof ops]).join(" ← "),
  );
}
