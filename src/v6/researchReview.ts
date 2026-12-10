import { sectionSourceIds } from '../../shared/model';
import type { V6Project } from './types';

export function projectReferences(p: V6Project, sections = p.sections || []) {
  const ids = new Set(sections.flatMap(section => section ? sectionSourceIds(section) : []));
  const sources = new Map(p.sources.map(source => [source.id, source]));
  return [...ids].flatMap(id => {
    const source = sources.get(id);
    return source ? [source] : [];
  });
}

export function researchReview(p: V6Project, usedCount = projectReferences(p).length) {
  if (!p.ro || p.ro.sourceMode === 'none') return [];
  const messages: string[] = [];
  const min = p.ro.minRefs;
  if (usedCount < min) messages.push((p.ro.language === 'Arabic')
    ? `المسودة استخدمت ${usedCount} مرجع من أصل ${min} مطلوب.`
    : `The draft cites ${usedCount} of the ${min} requested references.`);
  if (p.sections?.some(section => section && p.citationReview?.[section.id])) {
    messages.push((p.ro.language === 'Arabic')
      ? 'اتشالت إحالات غير مطابقة. راجع سند المعلومات قبل التسليم.'
      : 'Unmatched citations were removed. Check the evidence before submitting.');
  }
  return messages;
}

