import { describe, it, expect } from 'vitest';
import { makeTextBlocks, validateContent } from '../src/convert/options';
import { textSlides } from '../src/convert/generate';
import JSZip from 'jszip';

describe('paste to document',()=>{
  it('rejects over-limit content instead of silently truncating',()=>{
    expect(()=>validateContent(makeTextBlocks('word '.repeat(12000)))).not.toThrow();
    expect(()=>validateContent(makeTextBlocks('word '.repeat(12001)))).toThrow();
    expect(()=>validateContent(makeTextBlocks('a'.repeat(90001)))).toThrow();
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
  it('rejects decks over 50 slides',async()=>{
    await expect(textSlides(makeTextBlocks('study anatomy and shoulder motion '.repeat(1200)),'Lecture',new AbortController().signal)).rejects.toThrow(/50/);
  });
});
