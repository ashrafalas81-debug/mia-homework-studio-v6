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
