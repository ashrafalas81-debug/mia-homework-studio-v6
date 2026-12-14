import JSZip from 'jszip';
import {slidePaths} from '../edit/office';
import {PDFDocument} from 'pdf-lib';

// Offline fallback for explicitly positioned text boxes and embedded pictures only.
export async function simpleDeck(file:File,signal:AbortSignal){
  const zip=await JSZip.loadAsync(await file.arrayBuffer());
  const paths=await slidePaths(zip);
  if(!paths.length||paths.length>300)return;
  const read=async (path:string)=>{
    const raw=await zip.file(path)!.async('string');
    if(raw.length>6000000||/<!DOCTYPE/i.test(raw))throw Error('Invalid slide');
    const doc=new DOMParser().parseFromString(raw,'application/xml');
    if(doc.querySelector('parsererror'))throw Error('Invalid slide');
    return doc;
  };
  const find=(e:Element|Document,name:string)=>e.getElementsByTagNameNS('*',name)[0];
  const dim=find(await read('ppt/presentation.xml'),'sldSz');
  const w=Number(dim.getAttribute('cx')),h=Number(dim.getAttribute('cy'));
  if(!(w>0&&h>0&&w/h>=.4&&w/h<=3))return;
  const scale=1920/Math.max(w,h);
  const pdf=await PDFDocument.create();
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(w*scale);
  canvas.height=Math.round(h*scale);
  const ctx=canvas.getContext('2d')!;
  const color=(el:Element|undefined,fallback:string)=>{
    const hex=el&&find(el,'srgbClr')?.getAttribute('val');
    return hex&&/^[0-9a-f]{6}$/i.test(hex)?'#'+hex:fallback;
  };
  let total=0;
  try{
    for(const path of paths){
      signal.throwIfAborted();
      const doc=await read(path);
      const tree=find(doc,'spTree');
      const rels=await read(path.replace('slides/','slides/_rels/')+'.rels');
      const image=async(el:Element,x:number,y:number,width:number,height:number)=>{
        const id=find(el,'blip')?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','embed');
        const target=Array.from(rels.documentElement.children).find(n=>n.getAttribute('Id')===id)?.getAttribute('Target');
        if(!target||!/^\.\.\/media\/[\w.-]+\.(png|jpe?g)$/i.test(target))throw Error('Unsupported image');
        const blob=await zip.file(target.replace('../','ppt/'))!.async('blob');
        if(blob.size>16000000)throw Error('Large image');
        const bitmap=await createImageBitmap(blob);
        try{ctx.drawImage(bitmap,x,y,width,height)}finally{bitmap.close()}
      };
      const bg=find(doc,'bg');
      ctx.fillStyle=color(bg,'white');
      ctx.fillRect(0,0,canvas.width,canvas.height);
      if(bg&&find(bg,'blip'))await image(bg,0,0,canvas.width,canvas.height);
      for(const shape of Array.from(tree.children)){
        if(['nvGrpSpPr','grpSpPr'].includes(shape.localName))continue;
        if(!['sp','pic'].includes(shape.localName)||find(shape,'srcRect')?.attributes.length)return;
        const xf=find(shape,'xfrm');
        if(!xf||xf.attributes.length)return;
        const off=find(xf,'off'),size=find(xf,'ext');
        const x=Number(off.getAttribute('x'))*scale,y=Number(off.getAttribute('y'))*scale;
        const width=Number(size.getAttribute('cx'))*scale,height=Number(size.getAttribute('cy'))*scale;
        if(!(width>0&&height>0&&Number.isFinite(x+y+width+height)))return;
        if(shape.localName==='pic'){await image(shape,x,y,width,height);continue}
        const props=find(shape,'spPr');
        if(find(props,'prstGeom')?.getAttribute('prst')!=='rect'||find(props,'custGeom'))return;
        const fill=find(props,'solidFill');
        if(fill){ctx.fillStyle=color(fill,'white');ctx.fillRect(x,y,width,height)}
        const paragraphs=Array.from(shape.getElementsByTagNameNS('*','p'));
        if(!paragraphs.length&&!fill)return;
        const style=find(shape,'rPr');
        if(!style)return;
        const rtl=find(shape,'pPr')?.getAttribute('rtl')==='1';
        const align=find(shape,'pPr')?.getAttribute('algn');
        ctx.direction=rtl?'rtl':'ltr';
        ctx.textAlign=align==='ctr'?'center':align==='r'||(!align&&rtl)?'right':'left';
        ctx.fillStyle=color(style,'#202535');
        ctx.textBaseline='middle';
        let font=Math.min(height,Number(style.getAttribute('sz')||1800)*127*scale);
        let lines:string[]=[];
        for(let attempt=0;attempt<18;attempt++){
          ctx.font=(style.getAttribute('b')==='1'?'bold ':'')+font+'px Arial, sans-serif';
          lines=[];
          for(const p of paragraphs){
            let line='';
            for(const word of (p.textContent||'').trim().split(/\s+/)){
              if(line&&ctx.measureText(line+' '+word).width>width+1){lines.push(line);line=''}
              line+=(line?' ':'')+word;
            }
            lines.push(line);
          }
          if(lines.length*font<=height*1.02)break;
          font*=.91;
        }
        if(lines.length*font>height*1.05)return;
        const left=x+(ctx.textAlign==='center'?width/2:ctx.textAlign==='right'?width:0);
        lines.forEach((line,i)=>ctx.fillText(line,left,y+height/2+(i-(lines.length-1)/2)*font,width));
      }
      const jpg=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Image failed')),'image/jpeg',.94));
      if((total+=jpg.size)>29000000)return;
      const page=pdf.addPage([canvas.width/2,canvas.height/2]);
      page.drawImage(await pdf.embedJpg(await jpg.arrayBuffer()),{x:0,y:0,...page.getSize()});
    }
    return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'});
  }finally{canvas.width=0}
}
