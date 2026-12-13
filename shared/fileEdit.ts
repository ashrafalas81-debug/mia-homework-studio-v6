import { z } from 'zod';

export const editRequest = z.object({
  format: z.enum(['pdf','docx','pptx','txt','md']),
  batch: z.boolean().optional(),
  current: z.number().int().positive(),
  count: z.number().int().min(1).max(300),
  message: z.string().trim().min(1).max(4000),
  history: z.array(z.string().max(1600)).max(12),
  content: z.string().max(55000),
  attachment: z.string().max(12000),
  preview: z.string().max(1800000).regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/).optional(),
}).strict();

export const editProposal = z.object({
  action: z.enum(['answer','add','replace','page']),
  unit: z.number().int(),
  paragraph: z.number().int(),
  before: z.string(),
  text: z.string(),
  reply: z.string(),
}).strict();
export type Proposal = z.infer<typeof editProposal>;
export type Format = z.infer<typeof editRequest>['format'];
export function validateProposal(plan: Proposal, format: Format, count: number) {
  if (plan.action === 'answer') return !!plan.reply.trim();
  if (!plan.text.trim() || plan.text.length > 6000 || plan.unit < 1 || plan.unit > count) return false;
  if (plan.action === 'page') return format === 'pdf';
  if (plan.action === 'replace') return format !== 'pdf' && !!plan.before && plan.before !== plan.text;
  return true;
}

/** Reject leaked JSON delimiters and partial lists of explicit substitutions. */
export function validEdits(steps: Proposal[], request: {format:Format;count:number;message:string}, batch=false){
  if(!steps.length||steps.length>(batch?8:1))return false;
  if(steps.some(p=>!validateProposal(p,request.format,request.count) ||
    (steps.length>1&&p.action==='answer') ||
    (p.action!=='answer' && /[}\]]\s*,\s*\{\s*["']?(?:$|action|unit|paragraph|before|reply)|"\s*,\s*"(?:action|paragraph|before|reply)"\s*:/.test(p.text))))return false;
  if(steps[0].action==='answer')return true;
  const overlays=steps.filter(p=>p.action==='add'&&['pdf','pptx'].includes(request.format));
  if(new Set(overlays.map(p=>p.unit)).size!==overlays.length)return false;
  const pairs=request.message.match(/(?:\sبـ+\s*|->|→|\breplace\b|استبدل)/gi)||[];
  const minimum=Math.max(pairs.filter(v=>/بـ|->|→/.test(v)).length,pairs.filter(v=>/replace|استبدل/i.test(v)).length)
  return minimum<2||steps.length>=minimum;
}
