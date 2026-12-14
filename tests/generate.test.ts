import { describe, it, expect } from 'vitest';
import { makeTextBlocks, validateContent, pasteRanges } from '../src/convert/options';
import { textSlides } from '../src/convert/generate';
import JSZip from 'jszip';

describe('paste to document',()=>{
  it('rejects over-limit content instead of silently truncating',()=>{
    expect(()=>validateContent(makeTextBlocks('word '.repeat(100000)))).not.toThrow();
    expect(()=>validateContent(makeTextBlocks('word '.repeat(100001)))).toThrow();
    expect(()=>validateContent(makeTextBlocks('a'.repeat(800001)))).toThrow();
  });
  it('preserves words across slide boundaries as editable text',async()=>{
    const input=Array.from({length:400},(_,i)=>'term'+i);
    const out=await textSlides(makeTextBlocks(input.join(' ')),'Lecture',new AbortController().signal);
    const zip=await JSZip.loadAsync(await out.blob.arrayBuffer());
    const pages=zip.file(/^ppt\/slides\/slide\d+\.xml$/).sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
    expect(pages.length).toBeGreaterThan(1);
    const xml=await Promise.all(pages.map(page=>page.async('string')));
    expect(xml.join(' ').match(/term\d+/g)).toEqual(input);
  });
  it('splits on word boundaries without discarding any pasted content',()=>{
    const text='أول كلمة  ثم سطر جديد\nوالنهاية';
    const parts=pasteRanges(text,2,100);
    expect(parts.map(r=>text.slice(r.start,r.end)).join('')).toBe(text);
    expect(parts.length).toBe(3);
  });
  it('packages a deck exceeding 200 slides with a manifest',async()=>{
    const out=await textSlides(makeTextBlocks('study anatomy and shoulder motion '.repeat(3600)),'Lecture',new AbortController().signal);
    const zip=await JSZip.loadAsync(await out.blob.arrayBuffer());
    expect(zip.file(/pptx$/)).toHaveLength(2);
    expect(zip.file('index.txt')).toBeTruthy();
  });
});
