import { conversionLimits, makeTextBlocks, palettes, validateContent, type Palette, type TextBlock } from './options';

export type PremiumSource = { blocks: TextBlock[]; notes: string[] };

export async function readPremiumFile(file: File): Promise<PremiumSource> {
  if (!file.size || file.size > conversionLimits.premium.bytes) throw new Error('ارفع ملف بحجم لحد 50 ميجا.');
  if (/\.(txt|md)$/i.test(file.name)) {
    const blocks = makeTextBlocks(await file.text());
    validateContent(blocks);
    return { blocks, notes: [] };
  }
  if (!/\.docx$/i.test(file.name)) throw new Error('اختار ملف Word بصيغة DOCX، أو ملف نص TXT.');
  const { convertToHtml, images } = await import('mammoth');
  const parsed = await convertToHtml({ arrayBuffer: await file.arrayBuffer() }, {
    convertImage: images.imgElement(async () => ({ src: '' })),
  });
  const fragment = document.createElement('template');
  fragment.innerHTML = parsed.value;
  const content = fragment.content;
  const blocks: TextBlock[] = [];
  for (const element of content.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,tr')) {
    if (element.tagName === 'TR') {
      const cells = Array.from(element.children, cell => cell.textContent?.trim() ?? '');
      if (cells.some(Boolean)) blocks.push({ kind: 'body', text: cells.join(' | ') });
      continue;
    }
    if (element.closest('table') || (element.tagName !== 'LI' && element.closest('li'))) continue;
    if (element.tagName === 'LI') {
      const copy = element.cloneNode(true) as Element;
      copy.querySelectorAll('ul,ol').forEach(list => list.remove());
      const text = copy.textContent?.trim() ?? '';
      if (text) blocks.push({ kind: 'list', text });
      continue;
    }
    const copy = element.cloneNode(true) as Element;
    copy.querySelectorAll('br').forEach(mark => mark.replaceWith('\n'));
    const text = copy.textContent?.trim() ?? '';
    if (text) blocks.push({ kind: /^H[1-6]$/.test(element.tagName) ? 'heading' : 'body', text });
  }
  validateContent(blocks);
  const notes = [];
  if (content.querySelector('img')) notes.push('تنسيق Premium يستورد النص والعناوين. الصور غير مضمّنة.');
  if (content.querySelector('table')) notes.push('محتوى جداول Word هيظهر كسطور داخل الـPDF.');
  if (parsed.messages.length) notes.push('راجع المعاينة لو الملف فيه تنسيق خاص أو عناصر Word معقّدة.');
  return { blocks, notes };
}

function base64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

let fonts: Promise<string[]> | undefined;
function loadFonts() {
  if (!fonts) {
    fonts = Promise.all(['Academic.ttf', 'Academic-Bold.ttf'].map(async name => {
      const response = await fetch('/fonts/' + name);
      if (!response.ok) throw new Error('خط الـPDF مقدرش يتحمّل. جرّب تاني وانت متصل بالإنترنت.');
      return base64(await response.arrayBuffer());
    })).catch(error => { fonts = undefined; throw error; });
  }
  return fonts;
}

type MeasuredBlock = {
  kind: TextBlock['kind'] | 'title';
  heading: boolean;
  fontSize: number;
  lineHeight: number;
  spacing: number;
  rtl: boolean;
  x: number;
  lines: string[];
};

type PageSlice = {
  block: MeasuredBlock;
  start: number;
  end: number;
};

const PAGE_TOP = 25;
const PAGE_BOTTOM = 270;
const MIN_LAST_PAGE_LINES = 4;

function sliceCount(page: PageSlice[]) {
  let total = 0;
  for (const slice of page) total += slice.end - slice.start;
  return total;
}

function pageHeight(page: PageSlice[]) {
  let y = PAGE_TOP;
  for (const slice of page) {
    y += (slice.end - slice.start) * slice.block.lineHeight;
    if (slice.end === slice.block.lines.length) y += slice.block.spacing;
  }
  return y;
}

function pushSlice(page: PageSlice[], next: PageSlice) {
  const prev = page[page.length - 1];
  if (prev && prev.block === next.block && prev.end === next.start) {
    prev.end = next.end;
    return;
  }
  page.push(next);
}

function unshiftSlice(page: PageSlice[], next: PageSlice) {
  const first = page[0];
  if (first && first.block === next.block && next.end === first.start) {
    first.start = next.start;
    return;
  }
  page.unshift(next);
}

function paginateBlocks(measured: MeasuredBlock[]): PageSlice[][] {
  const pages: PageSlice[][] = [[]];
  let y = PAGE_TOP;

  const newPage = () => {
    if (pages[pages.length - 1].length > 0) {
      pages.push([]);
      y = PAGE_TOP;
    }
  };

  for (let i = 0; i < measured.length; i++) {
    const block = measured[i];
    const totalLines = block.lines.length;
    if (!totalLines) continue;

    const currentPage = pages[pages.length - 1];
    const hasContent = currentPage.length > 0;

    if (block.heading && block.kind !== 'title' && hasContent) {
      const next = measured[i + 1];
      const keepLines = next ? Math.min(next.lines.length, 2) : 0;
      const keepHeight =
        totalLines * block.lineHeight +
        block.spacing +
        (next ? keepLines * next.lineHeight : 0);
      const minHeadingHeight = block.lineHeight * Math.min(totalLines + 1, 4);
      if (y + Math.max(minHeadingHeight, keepHeight) > PAGE_BOTTOM) {
        newPage();
      }
    } else if (!block.heading && hasContent && totalLines <= 3) {
      if (y + totalLines * block.lineHeight > PAGE_BOTTOM) {
        newPage();
      }
    }

    let offset = 0;
    while (offset < totalLines) {
      const remaining = totalLines - offset;
      const fit = Math.floor((PAGE_BOTTOM - y + 1e-6) / block.lineHeight);
      if (fit <= 0) {
        if (pages[pages.length - 1].length === 0) {
          pushSlice(pages[pages.length - 1], { block, start: offset, end: offset + 1 });
          offset += 1;
          y += block.lineHeight;
          if (offset === totalLines) y += block.spacing;
          continue;
        }
        newPage();
        continue;
      }

      if (offset === 0 && fit === 1 && remaining >= 2 && pages[pages.length - 1].length > 0) {
        newPage();
        continue;
      }

      let take = Math.min(fit, remaining);
      if (take < remaining && remaining - take === 1 && take >= 3) {
        take -= 1;
      }

      pushSlice(pages[pages.length - 1], { block, start: offset, end: offset + take });
      offset += take;
      y += take * block.lineHeight;
      if (offset === totalLines) y += block.spacing;

      if (offset < totalLines) {
        newPage();
      }
    }
  }

  if (pages.length >= 2) {
    const prevPage = pages[pages.length - 2];
    const lastPage = pages[pages.length - 1];

    while (sliceCount(lastPage) < MIN_LAST_PAGE_LINES && prevPage.length > 0) {
      const tail = prevPage[prevPage.length - 1];
      if (tail.block.kind === 'title') break;

      const prevBeforeTail = prevPage[prevPage.length - 2];
      const attachHeading =
        !tail.block.heading &&
        tail.start === 0 &&
        prevBeforeTail?.block.kind === 'heading' &&
        prevPage.length > 2;

      const moveSlices = attachHeading ? [prevBeforeTail, tail] : [tail];
      const remainingPrev = prevPage.slice(0, prevPage.length - moveSlices.length);
      const hasNonTitleLeft = remainingPrev.some(s => s.block.kind !== 'title');

      if (hasNonTitleLeft) {
        const candidateLast = [...moveSlices, ...lastPage];
        if (pageHeight(candidateLast) <= PAGE_BOTTOM) {
          prevPage.length -= moveSlices.length;
          for (let k = moveSlices.length - 1; k >= 0; k--) {
            unshiftSlice(lastPage, moveSlices[k]);
          }
          continue;
        }
      }

      if (
        !attachHeading &&
        !tail.block.heading &&
        lastPage[0] &&
        tail.block === lastPage[0].block &&
        tail.end === lastPage[0].start
      ) {
        const tailLines = tail.end - tail.start;
        const need = MIN_LAST_PAGE_LINES - sliceCount(lastPage);
        const hasOtherBodyOnPrev = prevPage
          .slice(0, -1)
          .some(s => !s.block.heading && s.block.kind !== 'title');
        const minRetain = !hasOtherBodyOnPrev || tail.start === 0 ? 2 : 1;
        const maxPull = tailLines - minRetain;
        const pull = Math.min(need, maxPull);
        if (pull > 0) {
          const testHeight = pageHeight(lastPage) + pull * tail.block.lineHeight;
          if (testHeight <= PAGE_BOTTOM) {
            tail.end -= pull;
            lastPage[0].start -= pull;
          }
        }
      }
      break;
    }
  }

  return pages.filter(p => p.length > 0);
}

export async function buildPremium(
  title: string,
  blocks: TextBlock[],
  palette: Palette,
  size: 14 | 16,
  signal: AbortSignal,
  report: (text: string) => void
) {
  validateContent(blocks);
  const [{ jsPDF }, fontData] = await Promise.all([import('jspdf'), loadFonts()]);
  signal.throwIfAborted();
  const style = palettes[palette];
  const create = () => {
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true });
    ['normal', 'bold'].forEach((weight, i) => {
      const name = i ? 'Academic-Bold.ttf' : 'Academic.ttf';
      pdf.addFileToVFS(name, fontData[i]);
      pdf.addFont(name, 'Academic', weight);
    });
    return pdf;
  };

  let pdf = create();
  const width = 210, margin = 20;
  const maxTextWidth = width - margin * 2;
  let section = 0;
  let lastWeight: 'normal' | 'bold' | '' = '';
  let lastFontSize = 0;

  const measure = (text: string, kind: TextBlock['kind'] | 'title'): MeasuredBlock => {
    const heading = kind === 'heading' || kind === 'title';
    const weight: 'normal' | 'bold' = heading ? 'bold' : 'normal';
    const fontSize = kind === 'title' ? 27 : kind === 'heading' ? 19 : size;
    const lineHeight = fontSize * 0.47;
    const rtl = /[\p{Script=Arabic}]/u.test(text);
    const x = rtl ? width - margin : margin;
    if (lastWeight !== weight) {
      pdf.setFont('Academic', weight);
      lastWeight = weight;
    }
    if (lastFontSize !== fontSize) {
      pdf.setFontSize(fontSize);
      lastFontSize = fontSize;
    }
    const lines = pdf.splitTextToSize(text, maxTextWidth) as string[];
    return {
      kind,
      heading,
      fontSize,
      lineHeight,
      spacing: heading ? 6 : 3,
      rtl,
      x,
      lines,
    };
  };

  const measured: MeasuredBlock[] = [measure(title, 'title')];
  for (const [i, block] of blocks.entries()) {
    signal.throwIfAborted();
    const prefix = block.kind === 'heading' ? (++section + '  ') : block.kind === 'list' ? '•  ' : '';
    measured.push(measure(prefix + block.text, block.kind));
    if (i % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }

  signal.throwIfAborted();
  const plannedPages = paginateBlocks(measured);

  const parts: Blob[] = [];
  let page = 1;

  const startPage = () => {
    pdf.setFillColor(style.accent);
    pdf.rect(0, 0, width, 5, 'F');
    report(`بجهز صفحة ${page}…`);
  };

  function finish() {
    const count = pdf.getNumberOfPages();
    for (let i = 1; i <= count; i++) {
      pdf.setPage(i);
      pdf.setDrawColor(style.accent);
      pdf.line(margin, 279, width - margin, 279);
      pdf.setFont('Academic', 'normal');
      pdf.setFontSize(10);
      pdf.setTextColor(style.accent);
      pdf.text(String(parts.length * conversionLimits.premium.pages + i), width / 2, 286, { align: 'center' });
    }
    pdf.setProperties({ title });
    parts.push(pdf.output('blob'));
  }

  const nextPage = () => {
    ++page;
    if (pdf.getNumberOfPages() === conversionLimits.premium.pages) {
      finish();
      pdf = create();
    } else {
      pdf.addPage();
    }
    startPage();
  };

  startPage();
  for (let p = 0; p < plannedPages.length; p++) {
    if (p > 0) nextPage();
    if (page % 10 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
    let y = PAGE_TOP;
    for (const slice of plannedPages[p]) {
      const { block, start, end } = slice;
      pdf.setFont('Academic', block.heading ? 'bold' : 'normal');
      pdf.setFontSize(block.fontSize);
      if (block.heading && block.lines.length <= 4 && start === 0) {
        pdf.setFillColor(style.tint);
        pdf.roundedRect(
          margin - 3,
          y - block.lineHeight + 1,
          width - 2 * margin + 6,
          block.lineHeight * (end - start) + 4,
          2,
          2,
          'F'
        );
      }
      pdf.setTextColor(block.heading ? style.accent : '#182638');
      for (let idx = start; idx < end; idx++) {
        pdf.text(block.lines[idx], block.x, y, { align: block.rtl ? 'right' : 'left' });
        y += block.lineHeight;
      }
      if (end === block.lines.length) {
        y += block.spacing;
      }
    }
  }

  finish();
  return { parts, pages: page };
}
