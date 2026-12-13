import { afterEach, expect, it, vi } from 'vitest';
import { app } from '../server/app';
import { handleMessage, type Ctx } from '../src/v6/engine';
import type { V6Project } from '../src/v6/types';
import type { EditStep } from '../server/v6';

afterEach(() => vi.unstubAllGlobals());

function projectContext() {
  const headings = ['Introduction', 'Conclusion'];
  const project = {
    kind: 'research', title: 'Hand burn', status: 'ready', progress: '',
    sources: [], cover: {}, messages: [{ role: 'assistant', content: 'أضيف التقييم النقدي قبل الخاتمة؟' }],
    ro: { path: 'research', topic: 'Hand burn', sourceMode: 'none', pages: 5, language: 'English',
      level: 'UG', citationStyle: 'APA', minRefs: 0, recentYears: 10, extras: [], instructions: 'Retain the conclusion' },
    outline: headings.map(heading => ({ heading, words: 200, focus: heading })),
    sections: headings.map((heading, i) => ({ heading, id: 's' + (i+1), paragraphs: [{ text: 'original', sourceIds: [] }], tables: [], diagram: null })),
  } as unknown as V6Project;
  const say = vi.fn();
  const ctx: Ctx = { get: () => project, update: fn => fn(project), say, progress: vi.fn(), signal: new AbortController().signal };
  return { project, ctx, say };
}

function plan(steps: Partial<EditStep>[], fail = false) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    if (url.endsWith('/understand')) {
      const body = JSON.parse(String(init.body));
      expect(body.history.at(-1).content).toContain('التقييم');
      expect(body.context.brief).toBe('Retain the conclusion');
      return Response.json({ steps: steps.map(step => ({
        targets: [], instruction: 'Compare the protocols.', files: [], heading: '', reply: '', imageIndex: 0, ...step,
      })) });
    }
    if (fail) return Response.json({ error: 'INVALID_INPUT', message: 'Invalid request data.' }, { status: 400 });
    return app.fetch(new Request('http://x' + url, init), { ALLOW_LOCAL_MODE: 'true', MIA_MOCK_AI: 'true' });
  });
  return calls;
}

const add = { action: 'add', targets: [1], heading: 'Strengths and Limitations of the Protocol' } as const;
it('applies approved changes to original section numbers and undoes them as a unit', async () => {
  const { project, ctx, say } = projectContext();
  const before = structuredClone(project.sections);
  const calls = plan([{ action: 'cover_image', imageIndex: 1 }, { action: 'references_page' },
    { ...add, targets: [2] }, { action: 'revise', targets: [2] }, { action: 'send_files', files: ['premium_pdf'] }]);
  await handleMessage(ctx, 'خلي المرفق غلاف وضيف قبل الخاتمة التقييم وعدل الخاتمة وافصل المراجع وابعت PDF', null, [{ name: 'image.jpg', image: 'photo', text: '' }]);
  expect(calls).toHaveLength(3);
  expect(project.sections?.map(section => section?.heading)).toEqual(['Introduction', add.heading, 'Conclusion']);
  expect(new Set(project.sections?.map(section => section?.id)).size).toBe(3);
  expect(project.sections?.[2]?.paragraphs[0].text).toContain('[revised]');
  expect(project.docFormat?.referencesPage).toBe(true);
  expect(project.coverImage).toBe('photo');
  expect(say).toHaveBeenCalledTimes(1);
  expect(say.mock.calls[0][2]).toEqual(['premium_pdf']);
  await handleMessage(ctx, 'تراجع', null);
  expect(project.sections).toEqual(before);
  expect(project.outline).toHaveLength(2);
  expect(project.coverImage).toBeUndefined();
});
it('discards a partially applied batch and never announces success on server rejection', async () => {
  const { project, ctx, say } = projectContext();
  const before = structuredClone(project);
  plan([{ action: 'references_page' }, { ...add, targets: [1] }], true);
  await expect(handleMessage(ctx, 'نفذ', null)).rejects.toThrow('Invalid request data');
  expect(project).toEqual(before);
  expect(say).not.toHaveBeenCalled();
});
it('routes batch plans through the server and rejects out-of-range targets', async () => {
  const request = (message: string) => app.fetch(new Request('http://x/api/v6/edit/understand', {
    method:'POST', headers: { 'Content-Type':'application/json' },
    body: JSON.stringify({ batch:true, message, items:['Intro'], history:[], kind:'research', selected:null }),
  }), { ALLOW_LOCAL_MODE:'true', MIA_MOCK_AI:'true' });
  expect((await (await request('عدّل الجزء 1')).json() as any).steps[0].action).toBe('revise');
  expect((await request('عدّل الجزء 7')).status).toBe(422);
});

it('places an explicitly requested addition before the conclusion even if the planner chose the end', async () => {
  const { project, ctx } = projectContext();
  plan([{ ...add, targets: [2] }]);
  await handleMessage(ctx, 'ضيف قبل الخاتمة قسم جديد عن نقاط القوة والقيود', null);
  expect(project.sections?.map(s => s?.heading)).toEqual(['Introduction', add.heading, 'Conclusion']);
});

it('does not replay a stale cover operation when the student accepts the last example', async () => {
  const { project, ctx } = projectContext();
  const message = (role: 'user' | 'assistant', content: string) => ({ id: content, role, content, at: '' });
  project.messages = [
    message('user', 'عدل الغلاف'), message('assistant', 'اتعدل الغلاف'),
    message('user', 'اقترح مثال في المقدمة'), message('assistant', 'أضيف مثال التقييم؟'),
    message('user', 'نفذ'), { ...message('assistant', 'تعذر التنفيذ'), tone: 'error' },
  ];
  const calls = plan([{ action: 'revise', targets: [1] }, { action: 'cover' }]);
  await handleMessage(ctx, 'أيوه نفذ', null);
  expect(calls).toEqual(['/api/v6/edit/understand', '/api/v6/research/section']);
  expect(project.sections?.[0]?.paragraphs[0].text).toContain('[revised]');
  expect(project.cover).toEqual({});
});
