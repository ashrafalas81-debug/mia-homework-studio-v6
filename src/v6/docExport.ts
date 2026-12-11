import { defaults, project as blank, type AcademicSection, type Project } from '../../shared/model';
import { researchReview } from './researchReview';
import type { V6Project } from './types';

/** Adapts a v6 research/lab project to the proven PDF and Word design engines. */
export function toLegacy(p: V6Project): Project {
  const base = blank('research');
  const o = p.ro!;
  const sections = (p.sections || []).filter(Boolean) as AcademicSection[];
  return {
    ...base,
    id: p.id,
    title: p.title,
    settings: { ...defaults, language: o.language, citationStyle: o.citationStyle, theme: 'conference' },
    doc: { title: p.title, language: o.language, sections, limitations: researchReview(p) },
    sources: p.sources,
    selected: p.sources.map(s => s.id),
    brief: (o.path === 'lab' ? { taskType: 'lab-report' } : null) as any,
    cover: { enabled: true, student: p.cover.student, university: p.cover.university, faculty: p.cover.faculty, department: '', course: p.cover.course, professor: p.cover.professor, year: '', date: p.cover.date || new Date().toLocaleDateString('en-GB') },
    docImages: Object.fromEntries(sections.filter(s => (s as any).figure?.data).map(s => { const f = (s as any).figure; return [s.id, [{ data: f.data, width: f.width, height: f.height, caption: [f.caption, f.credit].filter(Boolean).join(' — ') }]]; })),
  };
}

export async function researchPdf(p: V6Project) {
  const { buildPdf } = await import('../pdfDesign');
  return buildPdf(toLegacy(p));
}

export async function researchWord(p: V6Project) {
  const { word } = await import('../export');
  const { DOC_THEMES, DEFAULT_DOC_STYLE } = await import('./docDesign');
  const theme = DOC_THEMES[p.docStyle?.theme || DEFAULT_DOC_STYLE.theme];
  const rtl = p.ro?.language === 'Arabic';
  const label = p.kind === 'lab' ? (rtl ? 'تقرير معملي' : 'Lab Report')
    : p.ro?.assignment ? (rtl ? 'تكليف دراسي' : 'Assignment') : (rtl ? 'بحث أكاديمي' : 'Research Paper');
  const line = { auto: 320, '1.15': 276, '1.5': 360, '2': 480 }[p.docFormat?.lineSpacing || 'auto'];
  const margin = { narrow: 850, normal: 1134, wide: 1474 }[p.docFormat?.margins || 'normal'];
  return word(toLegacy(p), { accent: theme.accent.slice(1), label, line, margin, coverImage: p.coverImage, referencesPage: p.docFormat?.referencesPage });
}
