import { describe, expect, it } from 'vitest';
import {
  extractPdfLines,
  extractPdfPageText,
  normalizeArabicPresentationForms,
  type PdfTextContentLike,
} from '../src/convert/pdfText';

describe('normalizeArabicPresentationForms', () => {
  it('normalizes Arabic Presentation Forms A/B to base Arabic letters', () => {
    const input = 'ﺩﻩ ﺳﻄﺮ ﺩﺭﺍﺳﻲ ﺗﺠﺮﻳﺒﻲ ﺭﻗﻢ 12';
    expect(normalizeArabicPresentationForms(input)).toBe('ده سطر دراسي تجريبي رقم 12');
  });

  it('normalizes Arabic lam-alef presentation ligatures', () => {
    expect(normalizeArabicPresentationForms('ﻻ ﻳﻮﺟﺪ ﻧﺺ')).toBe('لا يوجد نص');
  });

  it('leaves Latin, digits, math symbols, and superscripts intact', () => {
    const input = 'x² + y³ = ½ (a × b) ≤ 10⁴ — 1234567890 & ٠١٢٣٤٥٦٧٨٩';
    expect(normalizeArabicPresentationForms(input)).toBe(input);
  });

  it('preserves mixed Arabic presentation forms with Latin, numbers, and math', () => {
    const input = 'ﻣﻌﺎﺩﻟﺔ MRI: E = mc² + ½x³ ﺭﻗﻢ 42';
    expect(normalizeArabicPresentationForms(input)).toBe('معادلة MRI: E = mc² + ½x³ رقم 42');
  });
});

describe('extractPdfLines', () => {
  it('preserves item order, skips marked content, and never inserts undefined', () => {
    const content: PdfTextContentLike = {
      items: [
        { type: 'beginMarkedContentProps', id: 'p1_mc0' },
        { str: 'ﺩﻩ ﺳﻄﺮ', dir: 'rtl', hasEOL: false, height: 12, transform: [1, 0, 0, 1, 100, 700] },
        { type: 'endMarkedContent' },
        { str: 'ﺩﺭﺍﺳﻲ ﺭﻗﻢ 12', dir: 'rtl', hasEOL: true, height: 12, transform: [1, 0, 0, 1, 40, 700] },
      ],
    };

    const lines = extractPdfLines(content);
    expect(lines).toEqual(['ده سطر دراسي رقم 12']);
    expect(lines.join('\n')).not.toContain('undefined');
  });

  it('splits lines on hasEOL and handles empty hasEOL markers', () => {
    const content: PdfTextContentLike = {
      items: [
        { str: 'ﺍﻟﺴﻄﺮ ﺍﻷﻭﻝ', dir: 'rtl', hasEOL: false, height: 12, transform: [1, 0, 0, 1, 100, 700] },
        { str: '', dir: 'rtl', hasEOL: true, height: 12, transform: [1, 0, 0, 1, 100, 700] },
        { str: 'Line 2: H₂O + x²', dir: 'ltr', hasEOL: true, height: 12, transform: [1, 0, 0, 1, 100, 680] },
      ],
    };

    expect(extractPdfLines(content, { useYFallback: false })).toEqual([
      'السطر الأول',
      'Line 2: H₂O + x²',
    ]);
  });

  it('splits lines using Y-coordinate fallback when hasEOL is false', () => {
    const content: PdfTextContentLike = {
      items: [
        { str: 'ﺍﻟﻔﺼﻞ', dir: 'rtl', hasEOL: false, height: 12, transform: [1, 0, 0, 1, 200, 700] },
        { str: 'ﺍﻷﻭﻝ', dir: 'rtl', hasEOL: false, height: 12, transform: [1, 0, 0, 1, 150, 700] },
        { str: 'ﺍﻟﺴﻄﺮ ﺍﻟﺘﺎﻧﻲ', dir: 'rtl', hasEOL: false, height: 12, transform: [1, 0, 0, 1, 200, 680] },
      ],
    };

    expect(extractPdfLines(content, { useYFallback: true })).toEqual([
      'الفصل الأول',
      'السطر التاني',
    ]);
  });

  it('does not insert extra spaces when items already have boundary whitespace', () => {
    const content: PdfTextContentLike = {
      items: [
        { str: 'ﻣﺮﺣﺒﺎ ', dir: 'rtl', hasEOL: false, height: 12, transform: [1, 0, 0, 1, 100, 700] },
        { str: ' ﺑﻜﻢ', dir: 'rtl', hasEOL: true, height: 12, transform: [1, 0, 0, 1, 60, 700] },
      ],
    };

    expect(extractPdfLines(content)).toEqual(['مرحبا  بكم']);
  });
});

describe('extractPdfPageText', () => {
  const sample: PdfTextContentLike = {
    items: [
      { type: 'beginMarkedContent' },
      { str: 'ﺩﻩ ﺳﻄﺮ ﺩﺭﺍﺳﻲ ﺗﺠﺮﻳﺒﻲ ﺭﻗﻢ 12', dir: 'rtl', hasEOL: true },
      { type: 'endMarkedContent' },
      { str: 'Part 2: x² + ½', dir: 'ltr', hasEOL: false },
    ],
  };

  it('joins lines with newlines when preserveLineBreaks is true (chat extraction)', () => {
    expect(extractPdfPageText(sample, { preserveLineBreaks: true })).toBe(
      'ده سطر دراسي تجريبي رقم 12\nPart 2: x² + ½',
    );
  });

  it('joins lines with spaces when preserveLineBreaks is false (workspace units)', () => {
    expect(extractPdfPageText(sample, { preserveLineBreaks: false })).toBe(
      'ده سطر دراسي تجريبي رقم 12 Part 2: x² + ½',
    );
  });
});
