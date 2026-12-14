import type {Output} from './formats';

export async function bundle(parts:Output[],name:string,signal:AbortSignal):Promise<Output>{
  signal.throwIfAborted();
  if(parts.length===1)return parts[0];
  const {default:Zip}=await import('jszip');
  const archive=new Zip();
  let size=0;
  const index=[];
  for(const [i,part] of parts.entries()){
    signal.throwIfAborted();
    if((size+=part.blob.size)>160*1024*1024)throw Error('الناتج أكبر من 160 ميجا. حوّل نطاقات أصغر أو اختار JPG.');
    const file=String(i+1).padStart(3,'0')+'-'+part.name;
    archive.file(file,new Uint8Array(await part.blob.arrayBuffer()));
    index.push(file+' — '+part.detail);
  }
  archive.file('index.txt','\uFEFF'+index.join('\r\n'));
  const blob=await archive.generateAsync({type:'blob',streamFiles:true});
  signal.throwIfAborted();
  return {name:name+'.zip',blob,detail:parts.length+' أجزاء مرتبة داخل ZIP مع فهرس'};
}
