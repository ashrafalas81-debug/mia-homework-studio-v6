import JSZip from 'jszip';
import type { Format, Proposal } from '../../shared/fileEdit';

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const slides = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const xmlSpace = 'http://www.w3.org/XML/1998/namespace';
const groupSize = 16;

export type Placement = { top: number; size: number; color: string };
export type Unit = string[];
export type Office = {
  units: Unit[];
  apply: (change: Proposal, style: Placement) => Promise<Blob>;
};

function groups<T>(values: T[]) {
  const result: T[][] = [];
  for (let i = 0; i < values.length; i += groupSize) result.push(values.slice(i, i + groupSize));
  return result;
}

export function replaceParts(parts: string[], before: string, text: string) {
  const joined = parts.join('');
  const start = joined.indexOf(before);
  if (!before || start < 0 || joined.lastIndexOf(before) !== start)
    throw new Error('حدّد النص القديم مرة واحدة بالضبط داخل الفقرة.');
  const end = start + before.length;
  let offset = 0;
  return parts.map(part => {
    const left = offset;
    offset += part.length;
    if (offset <= start || left >= end) return part;
    return (left <= start ? part.slice(0, start-left) + text : '') + part.slice(Math.max(0, end-left));
  });
}

function plain(source: string): Office {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const units = groups(source.split(/\r?\n/));
  return {
    units,
    async apply(change) {
      const lines = units.flat();
      const index = (change.unit-1)*groupSize + change.paragraph-1;
      if (change.action === 'replace') lines[index] = replaceParts([lines[index]], change.before, change.text)[0];
      else lines.splice(index+1, 0, change.text);
      return new Blob([lines.join(newline)], { type: 'text/plain;charset=utf-8' });
    },
  };
}

async function xml(zip: JSZip, path: string) {
  const entry = zip.file(path);
  if (!entry) throw new Error('ملف Office ناقص أو محمي. جرّب نسخة محفوظة من البرنامج الأصلي.');
  const content = await entry.async('string');
  if (content.length > 12000000 || /<!DOCTYPE/i.test(content)) throw new Error('بنية الملف غير مدعومة.');
  const doc = new DOMParser().parseFromString(content, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('تعذّر قراءة محتوى الملف.');
  return doc;
}

const elements = (parent: Document | Element, ns: string, tag: string) =>
  Array.from(parent.getElementsByTagNameNS(ns, tag));

export async function slidePaths(zip: JSZip) {
  const presentation = await xml(zip, 'ppt/presentation.xml');
  const links = await xml(zip, 'ppt/_rels/presentation.xml.rels');
  const byId = new Map(Array.from(links.documentElement.children).map(node =>
    [node.getAttribute('Id'), node.getAttribute('Target')]));
  return elements(presentation, slides, 'sldId').map(node => {
    const target = byId.get(node.getAttributeNS(rel, 'id'));
    if (!target || !/^(?:\/ppt\/)?slides\/slide\d+\.xml$/.test(target))
      throw new Error('ترتيب الشرائح غير مدعوم في الملف ده.');
    return target.startsWith('/') ? target.slice(1) : 'ppt/' + target;
  });
}

function insertWord(doc: Document, anchor: Element, text: string) {
  const parent = anchor.parentElement;
  if (!parent || parent.namespaceURI !== word || !['body','tc','sdtContent'].includes(parent.localName))
    throw new Error('اختار فقرة عادية لإضافة النص بعدها.');
  const reference = anchor.nextSibling;
  for (const line of text.split('\n')) {
    const p = doc.createElementNS(word, 'w:p');
    const props = doc.createElementNS(word, 'w:pPr');
    const align = doc.createElementNS(word, 'w:jc');
    align.setAttributeNS(word, 'w:val', 'center');
    if (/\p{Script=Arabic}/u.test(line)) props.append(doc.createElementNS(word,'w:bidi'));
    props.append(align);
    const run = doc.createElementNS(word, 'w:r');
    const t = doc.createElementNS(word, 'w:t');
    t.setAttributeNS(xmlSpace, 'xml:space', 'preserve');
    t.textContent = line;
    run.append(t);
    p.append(props, run);
    parent.insertBefore(p, reference);
  }
}

async function insertBox(zip: JSZip, doc: Document, text: string, style: Placement) {
  const tree = elements(doc, slides, 'spTree')[0];
  const size = elements(await xml(zip, 'ppt/presentation.xml'), slides, 'sldSz')[0];
  if (!tree || !size) throw new Error('تعذر تحديد حجم الشريحة.');
  const width = Number(size.getAttribute('cx')), height = Number(size.getAttribute('cy'));
  const id = Math.max(0, ...elements(doc, slides, 'cNvPr').map(n => Number(n.getAttribute('id')))) + 1;
  const y = Math.round(height * style.top / 100);
  const shape = new DOMParser().parseFromString(`<p:sp xmlns:p="${slides}" xmlns:a="${drawing}">
    <p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="${Math.round(width*.06)}" y="${y}"/><a:ext cx="${Math.round(width*.88)}" cy="${height-y}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
    <p:txBody><a:bodyPr anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/></p:txBody></p:sp>`, 'application/xml').documentElement;
  const body = elements(shape, slides, 'txBody')[0];
  for (const line of text.split('\n')) {
    const paragraph = doc.createElementNS(drawing,'a:p');
    const props = doc.createElementNS(drawing,'a:pPr');
    props.setAttribute('algn','ctr');
    if (/\p{Script=Arabic}/u.test(line)) props.setAttribute('rtl','1');
    const run = doc.createElementNS(drawing,'a:r');
    const font = doc.createElementNS(drawing,'a:rPr');
    font.setAttribute('sz', String(style.size*100));
    const fill = doc.createElementNS(drawing,'a:solidFill');
    const color = doc.createElementNS(drawing,'a:srgbClr');
    color.setAttribute('val', style.color.slice(1).toUpperCase());
    fill.append(color);
    font.append(fill);
    const t = doc.createElementNS(drawing,'a:t');
    t.textContent = line;
    run.append(font, t);
    paragraph.append(props, run);
    body.append(paragraph);
  }
  tree.insertBefore(shape, Array.from(tree.children).find(node => node.localName === 'extLst') ?? null);
}

export async function openOffice(file: File, format: Format, signal: AbortSignal): Promise<Office> {
  if (format === 'txt' || format === 'md') {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (source.includes('\0')) throw new Error('اختار ملف نصّي UTF-8.');
    return plain(source);
  }
  const data = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(data);
  const isWord = format === 'docx';
  const paths = isWord ? ['word/document.xml'] : await slidePaths(zip);
  if (paths.length > 150 || !paths.length) throw new Error('اختار عرض من شريحة واحدة لحد ١٥٠ شريحة.');
  const ns = isWord ? word : drawing;
  const slideHeight = isWord ? 0 : Number(elements(await xml(zip,'ppt/presentation.xml'),slides,'sldSz')[0]?.getAttribute('cy'));
  const paragraphs = (doc: Document) => elements(doc, ns, 'p').filter(p =>
    (!slideHeight || Number(p.closest('sp')?.getElementsByTagNameNS(drawing,'off')[0]?.getAttribute('y') || 0)<slideHeight) &&
    elements(p, ns, 't').length && !elements(p, ns, 'p').length);
  const units: Unit[] = [];
  for (const path of paths) {
    signal.throwIfAborted();
    const doc = await xml(zip, path);
    const texts = paragraphs(doc).map(p => elements(p, ns, 't').map(t => t.textContent || '').join(''));
    if (isWord) units.push(...groups(texts));
    else units.push(texts);
  }
  return {
    units,
    async apply(change, style) {
      // Reopen the original for each attempt so a failed export never mutates a retry.
      const output = await JSZip.loadAsync(data);
      const path = paths[isWord ? 0 : change.unit - 1];
      const doc = await xml(output, path);
      const index = (isWord ? (change.unit-1)*groupSize : 0) + change.paragraph - 1;
      const anchor = paragraphs(doc)[index];
      if (change.action === 'replace') {
        if (!anchor) throw Error('النص ده مش قابل للتعديل. اختار نص ظاهر داخل الشريحة.');
        const nodes = elements(anchor, ns, 't');
        const parts = replaceParts(nodes.map(n => n.textContent || ''), change.before, change.text);
        nodes.forEach((node, i) => {
          if (node.textContent === parts[i]) return;
          node.textContent = parts[i];
          if (isWord) node.setAttributeNS(xmlSpace, 'xml:space', 'preserve');
        });
      } else if (isWord) insertWord(doc, anchor, change.text);
      else await insertBox(output, doc, change.text, style);
      output.file(path, new XMLSerializer().serializeToString(doc));
      return output.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: file.type });
    },
  };
}
