import type { Kind } from './v6/types';

export type Conversion = 'premium-pdf' | 'pdf-to-word' | 'pdf-to-powerpoint' | 'powerpoint-to-file';
export type View =
  | { name: 'home' }
  | { name: 'edit' }
  | { name: 'review' }
  | { name: 'files' }
  | { name: 'generate' }
  | { name: 'form'; kind: Kind }
  | { name: 'project'; id: string }
  | { name: 'convert'; tool?: Conversion }
  | { name: 'missing' };

export const formPaths: Record<Kind, string> = { research: '/research', deck: '/powerpoint', lab: '/lab-report' };

export function readView(path: string): View {
  const clean = path.replace(/\/+$/, '') || '/';
  if (clean === '/') return { name: 'home' };
  if (clean === '/edit') return { name: 'edit' };
  if (clean === '/review') return { name: 'review' };
  if (clean === '/files') return { name: 'files' };
  for (const kind of Object.keys(formPaths) as Kind[]) {
    if (clean === formPaths[kind]) return { name: 'form', kind };
  }
  const project = /^\/projects\/([a-z0-9_-]{1,80})$/i.exec(clean);
  if (project) return { name: 'project', id: project[1] };
  if (clean === '/generate') return { name: 'generate' };
  if (clean === '/convert') return { name: 'convert' };
  const tool = /^\/convert\/(premium-pdf|pdf-to-word|pdf-to-powerpoint|powerpoint-to-file)$/.exec(clean);
  if (tool) return { name: 'convert', tool: tool[1] as Conversion };
  return { name: 'missing' };
}

export function viewPath(view: View): string {
  if (view.name === 'form') return formPaths[view.kind];
  if (view.name === 'project') return '/projects/' + encodeURIComponent(view.id);
  if (view.name === 'convert') return view.tool ? '/convert/' + view.tool : '/convert';
  if (view.name === 'edit') return '/edit';
  if (view.name === 'review') return '/review';
  if (view.name === 'files') return '/files';
  if (view.name === 'generate') return '/generate';
  return '/';
}
