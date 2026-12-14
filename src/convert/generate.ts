import {bundle} from './volumes';
import {conversionLimits} from './options';
import type {TextBlock} from './options';
import type {PDFDocumentProxy} from 'pdfjs-dist';

export async function textSlides(blocks:TextBlock[],title:string,signal:AbortSignal,progress:(s:string)=>void=()=>{}){
  const {default:PowerPoint}=await import('pptxgenjs');

  const pages:{heading:string;lines:string[]}[]=[];
  let heading=title, lines:string[]=[];
  function flush(){
    if(lines.length)pages.push({heading,lines});
    lines=[];
  }
  for(const block of blocks){
    if(block.kind==='heading'&&block.text.length<=70){
      flush();
      heading=block.text;
      pages.push({heading,lines:[]});
      continue;
    }
    const words=((block.kind==='list'?'• ':'')+block.text).split(/\s+/);
    let line='';
    for(const word of words){
      if(word.length>65)throw Error('في كلمة أو رابط طويل جدًا. قسّمه لحد 65 حرف.');
      if(line.length+word.length>64){lines.push(line);line=''}
      line+=(line?' ':'')+word;
      if(lines.length===9)flush();
    }
    if(line)lines.push(line);
    if(lines.length===9)flush();
  }
  flush();
  const limit=conversionLimits.premium.slides;
  const parts=[];
  for(let start=0;start<pages.length;start+=limit){
    signal.throwIfAborted();
    const ppt=new PowerPoint();
    ppt.layout='LAYOUT_WIDE';
    const end=Math.min(start+limit,pages.length);
    progress('تجهيز الشرائح '+(start+1)+'–'+end+' من '+pages.length);
    for(let i=start;i<end;i++){
      const page=pages[i];
    signal.throwIfAborted();
    const slide=ppt.addSlide();
    slide.background={color:'102540'};
    const rtl=/\p{Script=Arabic}/u.test(page.heading+page.lines.join(''));
    const style={fontFace:'Arial',align:rtl?'right' as const:'left' as const,rtlMode:rtl,margin:0,fit:'shrink' as const};
    slide.addText(page.heading,{...style,x:.75,y:page.lines.length ? .35 : 2.8,w:11.8,h:1.1,fontSize:30,bold:true,color:'7FE3CA'});
    page.lines.forEach((line,j)=>slide.addText(line,{...style,x:.75,y:1.65+j*.55,w:11.8,h:.5,fontSize:21,color:'FFFFFF'}));
    slide.addText((i+1)+' / '+pages.length,{x:.7,y:6.95,w:2,h:.3,color:'B7CBDD',fontSize:12});
  }
    parts.push({blob:await ppt.write({outputType:'blob',compression:true}) as Blob,name:title+'.pptx',detail:'الشرائح '+(start+1)+'–'+end});
  }
  const output=await bundle(parts,title,signal);
  return {...output,detail:pages.length+' شريحة قابلة للتعديل'+(parts.length>1?' · '+output.detail:'')};
}

export async function pageImages(pdf:PDFDocumentProxy,pages:number[],format:'png'|'jpg',name:string,signal:AbortSignal,progress:(page:number)=>void){
  const {default:Zip}=await import('jszip');
  const zip=new Zip();
  let total=0;
  for(const n of pages){
    signal.throwIfAborted();
    progress(n);
    const page=await pdf.getPage(n);
    const base=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:2000/Math.max(base.width,base.height)});
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(viewport.width);
    canvas.height=Math.ceil(viewport.height);
    try{
      await page.render({canvas,canvasContext:canvas.getContext('2d')!,viewport,background:'white'}).promise;
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('تعذّر حفظ الصورة')),format==='png'?'image/png':'image/jpeg',.94));
      const file=name+'-'+String(n).padStart(3,'0')+'.'+format;
      if(pages.length===1)return {blob,name:file,detail:'صورة واحدة'};
      total+=blob.size;
      if(total>85*1024*1024)throw Error('الصور كبيرة. اختار نطاق أصغر أو JPG.');
      zip.file(file,blob);
    }finally{canvas.width=0;page.cleanup()}
  }
  return {blob:await zip.generateAsync({type:'blob'}),name:name+'-'+format+'.zip',detail:pages.length+' صور'};
}
