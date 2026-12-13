import { expect, it } from 'vitest';
import { readView, viewPath } from '../src/routes';
import { replaceParts } from '../src/edit/office';
import { validateProposal, type Proposal } from '../shared/fileEdit';

it('opens the independent editor on reload', () => {
  expect(readView('/edit/')).toEqual({ name:'edit' });
  expect(viewPath({name:'edit'})).toBe('/edit');
});

it('replaces a phrase split across formatted runs without erasing adjacent text', () => {
  expect(replaceParts(['First Study ', 'Ti', 'tle is here'], 'Study Title', 'Project')).toEqual(['First Project', '', ' is here']);
  expect(replaceParts(['Intro ', 'العنوان', ' التالي'], 'العنوان', 'الاسم')).toEqual(['Intro ', 'الاسم', ' التالي']);
  expect(() => replaceParts(['Title Title'],'Title','New')).toThrow();
  expect(() => replaceParts(['Intro'],'missing','New')).toThrow();
});

it('blocks requests for missing pages and unsupported changes before applying', () => {
  const plan: Proposal = {action:'replace', unit:1, paragraph:1, before:'old', text:'new', reply:''};
  expect(validateProposal(plan,'pdf',5)).toBe(false);
  expect(validateProposal(plan,'pptx',5)).toBe(true);
  expect(validateProposal({...plan,action:'page'},'docx',5)).toBe(false);
  expect(validateProposal({...plan,action:'add',unit:6},'pdf',5)).toBe(false);
});
