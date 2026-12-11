import fonts from './fonts.json';
import {renderAsync} from 'docx-preview';
import {Document,Packer,Paragraph,ImageRun,HeadingLevel} from 'docx';
import PptxGenJS from 'pptxgenjs';
import * as pdfjs from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs' with {type:'text'};
pdfjs.GlobalWorkerOptions.workerSrc=URL.createObjectURL(new Blob([worker],{type:'text/javascript'}));
const input=document.querySelector<HTMLInputElement>('#file')!, mode=document.querySelector<HTMLSelectElement>('#mode')!, start=document.querySelector('#start') as HTMLButtonElement,printButton=document.querySelector('#print') as HTMLButtonElement, preview=document.querySelector('#preview') as HTMLElement,status=document.querySelector('#status')!;
const reset=()=>{preview.replaceChildren();printButton.hidden=true;status.textContent='';};
const field=(id:string)=>document.getElementById(id) as HTMLInputElement;
function selectMode(){
  reset();input.value='';
  const generateWord=mode.value==='generate-word',premium=mode.value==='premium',doc=mode.value==='pdf';
  input.accept=generateWord?'.txt':premium?'.docx,.txt':doc?'.docx':'.pdf';
  field('design').hidden=!premium&&!generateWord;field('theme-row').hidden=generateWord;field('range').hidden=premium||doc||generateWord;
  field('first').value='1';field('last').value='';
  field('hint').textContent=generateWord?'الصق نص أو ارفع ملف TXT · لحد ٩٠ ألف حرف':premium?'نص أو Word حتى ١٥ ميجا · ٤٠ صفحة بعد التصميم':doc?'Word حتى ١٥ ميجا · راجع المعاينة قبل الطباعة':'PDF حتى ٢٠ ميجا · كل صفحة بتتحفظ كصورة داخل الملف. '+(mode.value==='word'?'حتى ٣٠ صفحة':'حتى ٢٥ شريحة');
}
function readRoute(){
  const value=location.hash.slice(1);
  const explicit=['pdf','word','slides','premium','generate-word'].includes(value);
  mode.value=explicit?value:'premium';
  const linked=location.protocol.startsWith('http')&&explicit;
  mode.closest('label')!.hidden=linked;
  const heading=document.querySelector('h1')!;
  heading.textContent=linked? mode.selectedOptions[0].text : 'أدوات الملفات';
  const back=document.querySelector<HTMLAnchorElement>('#back')!;
  back.href=mode.value==='generate-word'||mode.value==='premium'?'/generate':'/convert';
  selectMode();
}
mode.onchange=()=>{location.hash=mode.value;};window.addEventListener('hashchange',readRoute);readRoute();
if(location.protocol.startsWith('http'))field('back').hidden=false;
for(const id of ['text','title','student','theme','first','last'])field(id).addEventListener('input',reset);
input.onchange=reset;
printButton.onclick=()=>window.print();
function save(blob:Blob,name:string){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);}
start.onclick=async()=>{
  reset();const file=input.files?.[0];const premiumMode=mode.value==='premium';const generateWord=mode.value==='generate-word';
  if(!file&&!premiumMode&&!generateWord){status.textContent='اختار ملف الأول.';return;}
  const wordInput=mode.value==='pdf';
  if(file&&(!(generateWord?/\.txt$/i:premiumMode?/\.(docx|txt)$/i:wordInput?/\.docx$/i:/\.pdf$/i).test(file.name)||file.size>(wordInput||premiumMode||generateWord?15:20)*1048576)){status.textContent='راجع نوع الملف والحجم المسموح.';return;}
  document.querySelectorAll<HTMLInputElement>('main input,main textarea,main select').forEach(el=>el.disabled=true); start.disabled=true;status.textContent='بجهز الملف…';
  let pdf, loading;
  try{
    if(generateWord){
      const pasted=field('text').value.trim();
      if(file&&pasted)throw Error('اختار ملف أو نص واحد. امسح المصدر التاني.');
      const content=(file?await file.text():pasted).trim();
      if(!content||content.length>90000)throw Error('ضيف نص من حرف واحد لحد ٩٠ ألف حرف.');
      const title=field('title').value.trim()||file?.name.replace(/\.txt$/i,'')||'مستند دراسي';
      const student=field('student').value.trim();
      const paragraph=(text:string,heading?:typeof HeadingLevel.TITLE|typeof HeadingLevel.HEADING_1)=>
        new Paragraph({text,heading,bidirectional:/[\u0600-\u06ff]/.test(text),spacing:{after:140}});
      const children=[paragraph(title,HeadingLevel.TITLE)];
      if(student)children.push(paragraph(student));
      for(const line of content.split(/\r?\n/)){
        if(/^#{1,6}\s/.test(line))children.push(paragraph(line.replace(/^#{1,6}\s+/,''),HeadingLevel.HEADING_1));
        else children.push(paragraph(line));
      }
      save(await Packer.toBlob(new Document({title,sections:[{children}]})),title+'.docx');
      status.textContent='ملف Word جاهز للتعديل.';return;
    }
    if(premiumMode){
      if(file&&field('text').value.trim())throw Error('اختار ملف أو نص واحد. امسح المصدر التاني.');
      const {premium}=await import('./file-studio/premium');
      const title=field('title').value.trim()||file?.name.replace(/\.[^.]+$/,'')||'مستند دراسي';
      const blob=await premium(file,field('text').value,title,field('theme').value as any,field('student').value.trim(),msg=>status.textContent=msg,preview,fonts);
      save(blob,title+'.pdf');status.textContent='الـPDF جاهز. دي معاينة لأول صفحاته.';return;
    }
    if(!file)return;
    if(wordInput){
      const zip=await (await import('jszip')).default.loadAsync(file);
      const total=Object.values(zip.files).reduce((n,e)=>n+((e as any)._data?.uncompressedSize||0),0);
      if(total>80*1048576)throw Error('الملف كبير بعد فك الضغط.');
      await renderAsync(file,preview,preview,{inWrapper:true,useBase64URL:true,renderAltChunks:false});
      await Promise.all(Array.from(preview.querySelectorAll('img'),img=>img.decode()));
      await document.fonts.ready;
      printButton.hidden=false;status.textContent='راجع الصفحات ثم اختار حفظ PDF من الطباعة.';return;
    }
    loading=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});pdf=await loading.promise;
    const isWord=mode.value==='word',limit=isWord?30:25;
    const first=Number(field('first').value),last=Number(field('last').value||Math.min(pdf.numPages,first+limit-1));
    if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>pdf.numPages||last-first+1>limit)throw Error('راجع النطاق. الملف '+pdf.numPages+' صفحة والحد '+limit+' صفحة في المرة.');
    const sections=[], deck=new PptxGenJS();let dw=0,dh=0;
    for(let i=first;i<=last;i++){
      status.textContent='صفحة '+i+' من '+pdf.numPages;
      const page=await pdf.getPage(i),base=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(2000/Math.max(base.width,base.height),3)});
      const canvas=document.createElement('canvas');canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);
      await page.render({canvas,viewport:vp,background:'white'}).promise;
      const blob=await new Promise<Blob>(r=>canvas.toBlob(b=>r(b!),'image/jpeg',0.93));
      if(isWord){
        const w=Math.min(10000,Math.round(base.width*20)),h=Math.round(w*base.height/base.width);
        sections.push({properties:{page:{size:{width:w,height:h},margin:{top:0,right:0,bottom:0,left:0}}},children:[new Paragraph({spacing:{before:0,after:0},children:[new ImageRun({type:'jpg',data:new Uint8Array(await blob.arrayBuffer()),transformation:{width:w/15,height:h/15},floating:{horizontalPosition:{relativeFrom:'page',offset:0},verticalPosition:{relativeFrom:'page',offset:0}}})]})]});
      }else{
        if(i===first){dw=10;dh=10*base.height/base.width;deck.defineLayout({name:'Source',width:dw,height:dh});deck.layout='Source';}
        const scale=Math.min(dw/base.width,dh/base.height),w=base.width*scale,h=base.height*scale;
        deck.addSlide().addImage({data:canvas.toDataURL('image/jpeg',0.93),x:(dw-w)/2,y:(dh-h)/2,w,h});
      }
      page.cleanup();canvas.width=canvas.height=0;
    }
    const name=file.name.replace(/\.pdf$/i,'');
    if(isWord)save(await Packer.toBlob(new Document({sections})),name+'.docx');
    else save(await deck.write({outputType:'blob',compression:true}) as Blob,name+'.pptx');
    status.textContent='الملف جاهز.';
  }catch(e){status.textContent='تعذر التحويل. '+(e as Error).message;preview.replaceChildren();}
  finally{await loading?.destroy();document.querySelectorAll<HTMLInputElement>('main input,main textarea,main select').forEach(el=>el.disabled=false);start.disabled=false;}
};
