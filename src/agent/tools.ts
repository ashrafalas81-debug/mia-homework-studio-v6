import type { ReactNode, MutableRefObject } from "react";
import type { Decision, Task } from "../../shared/agent";
import type { Format } from "../convert/formats";
export const names: Record<Task, string> = {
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
export type Entry = { me?: boolean; text: string; body?: ReactNode };
export type Choice = [string, () => void];
export type Pending = {
  task: Task;
  request: string;
  op?: Decision["operation"];
  target?: Format;
  draft?: string;
  incomplete?: boolean;
  source?: File;
  arg?: string;
};
export const ext = (f: File) => f.name.split(".").pop()!.toLowerCase();
export const starter: Task[] = [
  "research",
  "deck",
  "convert",
  "edit",
  "review",
];
export const image = (f: File) =>
  /^image\//.test(f.type) || /^(jpg|jpeg|png|webp|heic)$/.test(ext(f));

export interface ToolContext {
  task: Task;
  file: File;
  fs: File[];
  prompt: string;
  message: string;
  signal: AbortSignal;
  route?: Decision;
  prev?: Pending;
  extra?: Partial<Pending>;
  say: (text: string, body?: ReactNode) => void;
  ask: (p: Pending, text: string, actions?: Choice[]) => void;
  submit: (
    chosen?: Task,
    fs?: File[],
    extra?: Partial<Pending>,
    message?: string,
  ) => Promise<void>;
  read: (file: File) => Promise<string>;
  all: () => Promise<string>;
  progress: (msg: string) => void;
  attach: (fs: File[]) => void;
  suggest: (choices: Choice[]) => void;
  cache: MutableRefObject<WeakMap<File, string>>;
  partial: MutableRefObject<WeakSet<File>>;
  advanced: (file: File) => void;
  result: (blob: Blob, name: string, detail: string) => void;
  edit: (e: { file: File; request: string }) => void;
}
