import {baseCss,fontCss,rasterize,W,H,clippedSlideText} from './slides';
import type {SlideState,DeckTheme} from './types';
import {imageSource} from './illustrations';

async function picture(img:HTMLImageElement) {
  if(!/^data:image\/(jpeg|png|webp);base64,/.test(img.src))return;
  await img.decode();
  if(!img.src.startsWith('data:image/webp'))return img.src;
  const canvas=document.createElement('canvas');
  canvas.width=img.naturalWidth;
  canvas.height=img.naturalHeight;
  canvas.getContext('2d')!.drawImage(img,0,0);
  return canvas.toDataURL('image/png');
}

// Keep decorative layers as a background. Text and illustrations are native Office objects.
export async function editableDeck(title:string,slides:SlideState[],theme:DeckTheme,rtl:boolean,progress:(s:string)=>void){
  const {default:PowerPoint}=await import('pptxgenjs');
  const ppt=new PowerPoint();
  ppt.layout='LAYOUT_WIDE';
  ppt.title=title;
  const css=await fontCss(theme,true)+baseCss(theme,rtl);
  const frame=document.createElement('iframe');
  frame.sandbox.add('allow-same-origin');
  frame.style.cssText='position:fixed;left:-20000px;width:1280px;height:720px;border:none';
  document.body.append(frame);
  try {
    for(const [index,s] of slides.entries()){
      if(s.status!=='done'||!s.html)continue;
      progress('بتجهيز العناصر القابلة للتعديل · '+(index+1));
      if((await clippedSlideText(s.html,css,rtl)).length)throw Error('راجع حجم النص في الشريحة '+(index+1));
      const slide=ppt.addSlide();
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('تعذّر فتح الشريحة')),10000);
        frame.onload=()=>{clearTimeout(timer);resolve()};
        frame.srcdoc='<html dir="'+(rtl?'rtl':'ltr')+'"><head><style>'+css+'body{margin:0}</style></head><body><div class="mia-root">'+s.html+'</div></body></html>';
      });
      const doc=frame.contentDocument!;
      await doc.fonts.ready;
      const root=doc.querySelector('.mia-root')!;
      const walker=doc.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      const texts=[];
      for(let node=walker.nextNode();node;node=walker.nextNode()){
        const parent=node.parentElement;
        const text=node.textContent?.trim();
        if(!parent||!text||parent.closest('svg,style,script,[aria-hidden=true]'))continue;
        const range=doc.createRange();
        range.selectNodeContents(node);
        const box=range.getBoundingClientRect();
        if(!box.width||!box.height)continue;
        const style=frame.contentWindow!.getComputedStyle(parent);
        const color=style.color.match(/\d+/g)?.slice(0,3).map(x=>Number(x).toString(16).padStart(2,'0')).join('');
        texts.push({text,box,color,font:parseFloat(style.fontSize),bold:Number(style.fontWeight)>=600,align:style.textAlign,rtl:style.direction==='rtl'});
        parent.style.setProperty('-webkit-text-fill-color','transparent');
        parent.style.textShadow='none';
      }
      const images=[];
      for(const img of root.querySelectorAll('img')){
        const data=await picture(img);
        if(!data)continue;
        const box=img.getBoundingClientRect();
        const padding=parseFloat(frame.contentWindow!.getComputedStyle(img).paddingLeft)||0;
        const factor=Math.min((box.width-2*padding)/img.naturalWidth,(box.height-2*padding)/img.naturalHeight);
        if(factor<=0)continue;
        const w=img.naturalWidth*factor,h=img.naturalHeight*factor;
        images.push({data,x:(box.left+(box.width-w)/2)/96,y:(box.top+(box.height-h)/2)/96,w:w/96,h:h/96});
        img.style.visibility='hidden';
        img.parentElement!.style.background='white';
      }
      slide.background={data:await rasterize(root.innerHTML,css,W,H,1.5,theme.bg,rtl?'rtl':'ltr','mia-root','image/png')};
      for(const image of images)slide.addImage(image);
      for(const t of texts){
        const {width,height,left,top}=t.box;
        slide.addText(t.text,{x:left/96,y:top/96,w:Math.min(W-left,width+3)/96,h:height/96,
          margin:0,breakLine:false,fit:'shrink',fontSize:t.font*.68,fontFace:t.rtl?'Arial':t.bold?theme.headingFont:theme.bodyFont,
          color:t.color?.length===6?t.color:'202735',bold:t.bold,align:t.align==='center'?'center':t.rtl||t.align==='right'?'right':'left',
          rtlMode:t.rtl,valign:'middle',paraSpaceAfter:0,paraSpaceBefore:0});
      }
      const credit=s.plan.art?imageSource(s.plan.art.src):'';
      if(s.notes||credit)slide.addNotes([s.notes,credit].filter(Boolean).join('\n'));
    }
    return await ppt.write({outputType:'blob',compression:true}) as Blob;
  }finally{frame.remove()}
}
