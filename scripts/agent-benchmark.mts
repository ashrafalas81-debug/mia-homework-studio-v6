// Explicit benchmark only. Fixed, synthetic inputs. No user records or server keys in the output.
import {app} from '../server/app'
const tests=[
 ['agent/brief',{kind:'research',text:'Assignment on Photosynthesis. Write 6 pages in English with at least 7 references in APA format. Submit as Word. Required sections: Introduction, Methods, Discussion.'}],
 ['file-edit',{batch:true,format:'txt',current:1,count:1,message:'استبدل Physics بـ Chemistry في أول سطر و Monday بـ Friday في تاني سطر',history:[],content:'[1/1] Class: Physics\n[1/2] Deadline: Monday',attachment:''}],
 ['deck/plan',{topic:'The water cycle',content:'Use evaporation, condensation, precipitation and collection. Water changes phase. Do not include statistics.',slides:5,language:'English',style:'modern',imagery:'diagrams',notes:true,audience:'Secondary students',premium:false,hybrid:true,sources:[]}]
] as const
if(!process.env.OPENROUTER_API_KEY || process.env.MIA_MOCK_AI==='true'||process.env.OPENROUTER_ENABLED!=='true'){
 console.log('MIA_BENCH disabled')
}else{
 for(const [path,input] of tests){
 const start=Date.now()
 try{
 const r=await app.fetch(new Request('https://example.invalid/api/v6/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(26000)}),process.env)
 const j:any=await r.json()
 const sample=!r.ok?j.code:path==='deck/plan'?j.slides.map((s:any)=>[s.title,s.layout,s.keyMessage]):j
 console.log('MIA_BENCH',JSON.stringify({path,status:r.status,ms:Date.now()-start,sample}).slice(0,1600))
 }catch{console.log('MIA_BENCH failed',path)}
 }
}
