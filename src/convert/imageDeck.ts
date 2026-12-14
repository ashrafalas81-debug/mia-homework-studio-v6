// My Homework exports a full-page JPEG plus an off-canvas searchable title.
// Accept only that shape. Editable or transformed decks need the Office renderer.
import JSZip from 'jszip';
import { slidePaths } from '../edit/office';

export async function imageDeck(file:File,signal:AbortSignal) {
  const zip=await JSZip.loadAsync(await file.arrayBuffer());
  const paths=await slidePaths(zip);
  if(!paths.length || paths.length>300)return;
  const read=async(path:string)=>new DOMParser().parseFromString(await zip.file(path)!.async('string'),'application/xml');
  const dim=(await read('ppt/presentation.xml')).getElementsByTagNameNS('*','sldSz')[0];
  const w=Number(dim.getAttribute('cx')), h=Number(dim.getAttribute('cy'));
  if(w!==12192000||h!==6858000)return;
  const {PDFDocument}=await import('pdf-lib');
  const pdf=await PDFDocument.create();
  for(const path of paths){
    signal.throwIfAborted();
    const doc=await read(path);
    const all=(tag:string)=>Array.from(doc.getElementsByTagNameNS('*',tag));
    if(all('pic').length!==1||all('sp').length!==1||all('graphicFrame').length||all('grpSp').length||all('cxnSp').length||all('srcRect').length)return;
    const off=all('sp')[0].getElementsByTagNameNS('*','off')[0];
    const x=all('pic')[0].getElementsByTagNameNS('*','xfrm')[0];
    if(!x||x.attributes.length||off?.getAttribute('y')!==String(h))return;
    const pos=x.getElementsByTagNameNS('*','off')[0], size=x.getElementsByTagNameNS('*','ext')[0];
    if(pos.getAttribute('x')!=='0'||pos.getAttribute('y')!=='0'||Math.abs(Number(size.getAttribute('cx'))-w)>400||size.getAttribute('cy')!==String(h))return;
    const id=all('blip')[0].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','embed');
    const links=await read(path.replace('slides/','slides/_rels/')+'.rels');
    const target=Array.from(links.documentElement.children).find(el=>el.getAttribute('Id')===id)?.getAttribute('Target');
    if(!target||!/^\.\.\/media\/image-\d+-\d+\.jpeg$/.test(target))return;
    const bytes=await zip.file(target.replace('../','ppt/'))!.async('uint8array');
    const img=await pdf.embedJpg(bytes);
    if(img.width!==1920||img.height!==1080)return;
    pdf.addPage([960,540]).drawImage(img,{x:0,y:0,width:960,height:540});
  }
  return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'});
}
