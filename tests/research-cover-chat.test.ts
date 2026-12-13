import { expect, it, vi } from 'vitest';
import { handleMessage, type Ctx } from '../src/v6/engine';
import type { V6Project } from '../src/v6/types';

it('applies the attached cover and separate references in one Egyptian Arabic chat request', async () => {
  const project = {
    kind: 'research', title: 'Trigger points', status: 'ready', progress: '',
    sources: [], messages: [], cover: {},
    outline: [{ heading: 'Introduction' }], sections: [{ heading: 'Introduction' }],
  } as unknown as V6Project;
  const say = vi.fn();
  const ctx: Ctx = {
    get: () => project, update: update => update(project), say,
    progress: vi.fn(), signal: new AbortController().signal,
  };
  const image = 'data:image/jpeg;base64,AAAA';
  const planner = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ steps: [
    { action: 'cover_image', targets: [], imageIndex: 1, files: [] },
    { action: 'references_page', targets: [], files: [] },
    { action: 'pick_image', targets: [1], files: [] },
  ] }));
  await handleMessage(ctx, 'ممكن تغير الكافر عشان ملوش علاقه بالموضوع وتخلي ال رفيرنسس ف مكان لوحدها؟ وتضيف بعض الصور، زي دي مثلا خليها كافر', null,
    [{ name: 'cover.jpg', image, text: '' }]);
  planner.mockRestore();
  expect(project.coverImage).toBe(image);
  expect(project.docFormat?.referencesPage).toBe(true);
  expect(say.mock.calls[0][2]).toContain('pick_image:0');
  await handleMessage(ctx, 'تراجع', null);
  expect(project.coverImage).toBeUndefined();
  expect(project.docFormat).toBeUndefined();
});
