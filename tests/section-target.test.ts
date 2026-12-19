import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FORMAT,
  displaySections,
  resolveDisplayTarget,
  formatVisibleSectionRef,
  sectionExcerpt,
} from '../src/v6/docDesign';

describe('displaySections & visible section targeting', () => {
  it('skips an unnumbered Abstract so visible section 2 maps to internal index 3', () => {
    const headings = ['Abstract', 'Introduction', 'Clinical Applications', 'Conclusion'];
    const secs = displaySections(headings, DEFAULT_FORMAT, false);

    expect(secs.map(s => ({ internal: s.internalNumber, display: s.displayNumber, label: s.label }))).toEqual([
      { internal: 1, display: null, label: '' },
      { internal: 2, display: 1, label: '01' },
      { internal: 3, display: 2, label: '02' },
      { internal: 4, display: 3, label: '03' },
    ]);

    // "الجزء التاني" / Section 2 resolves to internal 3 (Clinical Applications), never Abstract or Introduction
    expect(resolveDisplayTarget(2, secs)).toBe(3);
    expect(secs[0].plannerItem).toBe('[Unnumbered] Abstract');
    expect(secs[2].plannerItem).toBe('[Section 2 / 02] Clinical Applications');
  });

  it('handles Arabic الملخص as unnumbered first section and formats RTL references', () => {
    const headings = ['الملخص', 'المقدمة', 'الأمثلة الإكلينيكية'];
    const secs = displaySections(headings, DEFAULT_FORMAT, true);

    expect(secs[0].displayNumber).toBeNull();
    expect(secs[0].label).toBe('');
    expect(resolveDisplayTarget(2, secs)).toBe(3);
    expect(formatVisibleSectionRef(secs[2], true)).toBe('الجزء 02 (الأمثلة الإكلينيكية)');
    expect(formatVisibleSectionRef(secs[0], true)).toBe('الملخص');
  });

  it('numbers from 1 normally when the first section is not an Abstract/Summary', () => {
    const headings = ['Introduction', 'Methods', 'Results'];
    const secs = displaySections(headings, DEFAULT_FORMAT, false);

    expect(secs.map(s => s.displayNumber)).toEqual([1, 2, 3]);
    expect(resolveDisplayTarget(2, secs)).toBe(2);
  });

  it('trims real section text into a concise excerpt without inventing content', () => {
    const longText = 'A'.repeat(160);
    expect(sectionExcerpt({ paragraphs: [{ text: longText }] }, 20)).toBe('A'.repeat(20) + '…');
    expect(sectionExcerpt({ paragraphs: [] })).toBe('');
    expect(sectionExcerpt(null)).toBe('');
  });
});
