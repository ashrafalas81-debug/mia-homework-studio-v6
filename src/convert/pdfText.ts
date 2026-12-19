const ARABIC_PRESENTATION_FORMS_RE = /[\uFB50-\uFDFF\uFE70-\uFEFC]/g;

export interface PdfTextItemLike {
  str: string;
  hasEOL?: boolean;
  height?: number;
  transform?: readonly number[];
  dir?: string;
}

export interface PdfMarkedContentLike {
  type: string;
  id?: string;
}

export type PdfContentItemLike = PdfTextItemLike | PdfMarkedContentLike;

export interface PdfTextContentLike {
  items: readonly PdfContentItemLike[];
}

export interface ExtractPdfLinesOptions {
  useYFallback?: boolean;
}

export interface ExtractPdfPageTextOptions {
  preserveLineBreaks?: boolean;
  useYFallback?: boolean;
}

export function isPdfTextItem(item: PdfContentItemLike): item is PdfTextItemLike {
  return typeof item === 'object' && item !== null && 'str' in item && typeof item.str === 'string';
}

export function normalizeArabicPresentationForms(text: string): string {
  return text.replace(ARABIC_PRESENTATION_FORMS_RE, (ch) => ch.normalize('NFKC'));
}

export function extractPdfLines(
  content: PdfTextContentLike,
  options: ExtractPdfLinesOptions = {},
): string[] {
  const { useYFallback = true } = options;
  const lines: string[] = [];
  let line = '';
  let lastY: number | undefined;

  for (const item of content.items) {
    if (!isPdfTextItem(item)) continue;

    const str = normalizeArabicPresentationForms(item.str);
    const y = typeof item.transform?.[5] === 'number' ? item.transform[5] : undefined;

    if (
      useYFallback &&
      line &&
      lastY !== undefined &&
      y !== undefined &&
      Math.abs(y - lastY) > Math.max((item.height ?? 0) * 0.65, 3)
    ) {
      const trimmed = line.trim();
      if (trimmed) lines.push(trimmed);
      line = '';
    }

    if (str) {
      line += (line && !/\s$/.test(line) && !/^\s/.test(str) ? ' ' : '') + str;
    }

    if (y !== undefined) {
      lastY = y;
    }

    if (item.hasEOL) {
      const trimmed = line.trim();
      if (trimmed) lines.push(trimmed);
      line = '';
    }
  }

  const tail = line.trim();
  if (tail) lines.push(tail);

  return lines;
}

export function extractPdfPageText(
  content: PdfTextContentLike,
  options: ExtractPdfPageTextOptions = {},
): string {
  const { preserveLineBreaks = false, useYFallback = false } = options;
  const lines = extractPdfLines(content, { useYFallback });
  return lines.join(preserveLineBreaks ? '\n' : ' ');
}
