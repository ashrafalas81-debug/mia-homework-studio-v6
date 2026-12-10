import fs from 'node:fs';
import {gzipSync} from 'node:zlib';
import {build} from 'esbuild';
const names={'cairo':'Cairo','inter':'Inter','montserrat':'Montserrat','playfair-display':'Playfair Display','lato':'Lato','poppins':'Poppins','open-sans':'Open Sans'};
const fonts=fs.readdirSync('public/fonts/slides').flatMap(name=>{
  const match=name.match(/^(.+)-(arabic|latin)-(\d+)-normal.woff2$/),family=match&&names[match[1]];
  if(!family)return [];
  const data=fs.readFileSync('public/fonts/slides/'+name).toString('base64');
  return [{family,css:"@font-face{font-family:'"+family+"';font-weight:"+match[3]+";src:url(data:font/woff2;base64,"+data+") format('woff2');"+(match[2]==='arabic'?'unicode-range:U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF;':'')+"}"}];
});
const result=await build({entryPoints:['visual.ts'],bundle:true,minify:true,format:'esm',write:false,plugins:[{name:'embedded-fonts',setup(b){b.onResolve({filter:/^\.\/fonts\.json$/},()=>({path:'fonts',namespace:'local'}));b.onLoad({filter:/.*/,namespace:'local'},()=>({contents:JSON.stringify(fonts),loader:'json'}))}}]});
const encoded=gzipSync(result.outputFiles[0].contents).toString('base64');
fs.writeFileSync('public/file-conversion.html',fs.readFileSync('file-studio/shell.html','utf8')+'<script type=module>const data=Uint8Array.from(atob("'+encoded+'"),c=>c.charCodeAt(0));const raw=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();await import(URL.createObjectURL(new Blob([raw],{type:"text/javascript"})));</script></html>');
