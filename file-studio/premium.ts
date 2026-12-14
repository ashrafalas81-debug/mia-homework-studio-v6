import {DOC_THEMES, DEFAULT_FORMAT, coverPage, documentCss, pageFrame, paginateBlocks} from '../src/v6/docDesign';
import {fontCss, rasterize} from '../src/v6/slides';
import {jsPDF} from 'jspdf';
import * as mammoth from 'mammoth';
import JSZip from 'jszip';


const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
type Block=Parameters<typeof paginateBlocks>[0][number];
const tag=(html:string):Block=>({kind:'html',html});
async function importBlocks(file:File|undefined,text:string){
  const blocks:Block[]=[];
  let headings=0;
  const heading=(s:string)=>blocks.push({kind:'sec',sec:headings++,html:'<div class="sh-wrap"><div class="sh"><h2>'+esc(s)+'</h2></div><div class="bar"></div></div>'});
  if(!file||/\.txt$/i.test(file.name)){
    const value=file?await file.text():text;
    if(value.length>800000)throw Error('النص أطول من ٨٠٠ ألف حرف.');
    for(const line of value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
      if(/^#{1,6}\s/.test(line))heading(line.replace(/^#{1,6}\s+/,''));
      else blocks.push({kind:'p',text:line});
    }
    return blocks;
  }
  const data=await file.arrayBuffer(),zip=await JSZip.loadAsync(data);
  if(Object.values(zip.files).reduce((n,e)=>n+((e as any)._data?.uncompressedSize||0),0)>80*1048576)throw Error('الملف كبير بعد فك الضغط.');
  const parsed=await mammoth.convertToHtml({arrayBuffer:data});
  const body=new DOMParser().parseFromString(parsed.value,'text/html').body;
  if((body.textContent||'').length>800000)throw Error('محتوى الملف أطول من ٨٠٠ ألف حرف.');
  const pictures=Array.from(body.querySelectorAll('img'));
  for(const img of pictures){
    if(!/^data:image\/(png|jpeg|gif|webp);base64,/i.test(img.src))throw Error('نوع صورة غير مدعوم. استخدم حفظ شكل Word الأصلي.');
    const decoded=new Image();decoded.src=img.src;await decoded.decode();
    const scale=Math.min(1,1380/decoded.naturalWidth,900/decoded.naturalHeight);
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(decoded.naturalWidth*scale));canvas.height=Math.max(1,Math.round(decoded.naturalHeight*scale));
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(decoded,0,0,canvas.width,canvas.height);
    img.src=canvas.toDataURL('image/jpeg',0.91);img.width=Math.min(610,canvas.width,Math.round(360*canvas.width/canvas.height));img.height=Math.max(1,Math.round(img.width*canvas.height/canvas.width));canvas.width=canvas.height=0;
  }
  function inline(node:Node):string{
    if(node.nodeType===3)return esc(node.textContent||'');
    if(!(node instanceof Element))return '';
    if(node instanceof HTMLImageElement)return '<img width="'+node.width+'" height="'+node.height+'" src="'+node.src+'" style="max-width:100%;object-fit:contain"/>';
    if(node.tagName==='BR')return '<br/>';
    const content=Array.from(node.childNodes,inline).join('');
    const name=node.tagName.toLowerCase();
    return ['strong','em','u','sup','sub'].includes(name)?'<'+name+'>'+content+'</'+name+'>':content;
  }
  for(const el of Array.from(body.children)){
    if(/^H[1-6]$/.test(el.tagName)&&!el.querySelector('img')){heading(el.textContent||'');continue;}
    if(el instanceof HTMLTableElement){
      for(const row of Array.from(el.rows)){
        const cells=Array.from(row.cells,c=>'<td colspan="'+c.colSpan+'">'+inline(c)+'</td>');
        blocks.push(tag('<table style="table-layout:fixed"><tbody><tr>'+cells.join('')+'</tr></tbody></table>'));
      }
    }else if(el.matches('ol,ul')){
      Array.from(el.children).forEach((li,i)=>blocks.push(tag('<p>'+ (el.tagName==='OL'?(i+1)+'. ':'• ')+inline(li)+'</p>')));
    }else if(!el.querySelector('img,strong,em,u,sup,sub,br'))blocks.push({kind:'p',text:el.textContent||''});
    else blocks.push(tag('<p>'+inline(el)+'</p>'));
  }
  return blocks;
}
export async function premium(file:File|undefined,text:string,title:string,theme:keyof typeof DOC_THEMES, student:string,report:(s:string)=>void,preview?:HTMLElement, fonts?: { family: string; css: string }[], signal?: AbortSignal, emitPart?:(part:Blob)=>Promise<void>){
  const blocks=await importBlocks(file,text);
  if(blocks.some(b=>b.kind==='p'&&/\S{500,}/.test(b.text)))throw Error('النص فيه سلسلة طويلة جدًا بدون مسافات. قسّمها قبل التنسيق.');
  if(!blocks.length)throw Error('أضف محتوى للمستند.');
  const rtl=/[\u0600-\u06ff]/.test(title+blocks.slice(0,12).map(b=>'text' in b?b.text:b.html.replace(/<[^>]*>/g,'')).join(''));
  const t={...DOC_THEMES[theme]};if(rtl)t.heading=t.body='Cairo';
  const selected=fonts ? fonts.filter(f=>[t.heading,t.body,'Cairo'].includes(f.family)).map(f=>f.css).join('\n') : await fontCss({ headingFont: t.heading, bodyFont: t.body } as Parameters<typeof fontCss>[0], true);
  const css=selected+documentCss(t,{fs:18,lh:1.6,ps:14},rtl)+'.mp p,.mp td{overflow-wrap:anywhere}.mp table{margin-bottom:1px}.mp img{vertical-align:middle}';
  const host=document.createElement('div');host.className='mp';host.dir=rtl?'rtl':'ltr';host.style.cssText='position:fixed;left:-20000px;visibility:hidden';host.innerHTML='<style>'+css+'</style><div class="content"></div>';document.body.append(host);
  try{
    await Promise.all([t.heading,t.body].flatMap(f=>[400,700,800].map(w=>document.fonts.load(w+' 18px "'+f+'"'))));
    const flow=host.querySelector('.content')!;
    for(const b of blocks)if(b.kind==='html'){flow.innerHTML=b.html;if(flow.scrollHeight>flow.clientHeight+1)throw Error('جزء من المستند أطول من صفحة. استخدم حفظ شكل Word الأصلي.');}
    flow.replaceChildren();
    const layout=paginateBlocks(blocks,host);const total=layout.pages.length+1;
    if(total>(emitPart?500:200))throw Error('عدد الصفحات أكبر من الحد المتاح. قسّم ملف Word عند عناوين الفصول.');
    const project={kind:'research',title,cover:{student}} as Parameters<typeof coverPage>[0];
    const pages=[coverPage(project,t,rtl,null).replace(rtl?'بحث أكاديمي':'Academic Research Paper',rtl?'مستند دراسي':'Study document'),...layout.pages.map((page,i)=>pageFrame(page,title,'My Homework',i+2,total,t,DEFAULT_FORMAT,student))];
    let pdf=new jsPDF({unit:'mm',format:'a4',compress:true});pdf.setProperties({title});
    for(let i=0;i<pages.length;i++){
      signal?.throwIfAborted();
      report('تصميم صفحة '+(i+1)+' من '+total);
      const image=await rasterize(pages[i],css,794,1123,1.75,'#fff',rtl?'rtl':'ltr','mp');
      if(emitPart&&i>0&&i%100===0){
        await emitPart(pdf.output('blob'));
        pdf=new jsPDF({unit:'mm',format:'a4',compress:true});
        pdf.setProperties({title});
      }else if(i)pdf.addPage();
      pdf.addImage(image,'JPEG',0,0,210,297,undefined,'FAST');
      if(preview&&i<3){const thumbnail=new Image();thumbnail.src=image;thumbnail.alt='صفحة '+(i+1);thumbnail.className='thumb';preview.append(thumbnail);}
    }
    return pdf.output('blob');
  }finally{host.remove();}
}
