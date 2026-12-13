import { applyBatch } from './batch';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../store';
import { download, pdfWork } from '../files';
import { readFile, toJpeg } from '../v6/readFile';
import { validateProposal, type Proposal } from '../../shared/fileEdit';
import { applyPdf, drawLayer, renderPage, suggestStyle } from './pdf';
import { contextFor, manualPlan, readDocument, storage, type DocumentData, type Message, type Session } from './workspace';
import { replaceParts, type Placement } from './office';
import './editor.css';

const initialStyle = { top: 65, size: 16, color: '#122e49' };
const assistant = (text: string) => ({ user: false, text });
const names = { pdf:'صفحة', pptx:'شريحة', docx:'مجموعة فقرات', txt:'مجموعة سطور', md:'مجموعة سطور' };

export default function FileEditor({back,seed}: {back: (file?:File) => void;seed?:{file:File;request:string}}) {
  const [doc, setDoc] = useState<DocumentData>();
  const [current, setCurrent] = useState(1);
  const [paragraph, setParagraph] = useState(1);
  const clearing = useRef(false);
  const [versions,setVersions] = useState<File[]>([]);
  const [batch,setBatch] = useState<Proposal[]>([]);
  const [previous, setPrevious] = useState<File>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [message, setMessage] = useState('');
  const [attachment, setAttachment] = useState<File>();
  const [plan, setPlan] = useState<Proposal>();
  const [picture, setPicture] = useState<HTMLImageElement>();
  const [style, setStyle] = useState<Placement>(initialStyle);
  const [busy, setBusy] = useState('بفتح المحرر…');
  const [error, setError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [page, setPage] = useState<Awaited<ReturnType<typeof renderPage>>>();
  const [loading, setLoading] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const chat = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const pdf = doc?.pdf;
  const format = doc?.format;
  const unit = plan?.unit ?? current;
  const blankPage = plan?.action === 'page';
  const lines = doc?.units[unit-1] || [];
  const locked = !!busy || loading;
  const layerMode = !!pdf || (format === 'pptx' && plan?.action === 'add');

  function cancelPlan() {
    setPlan(undefined);
    setBatch([]);
    setPicture(undefined);
    setError('');
  }

  async function run(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const ac = new AbortController();
    controller.current = ac;
    setBusy(label);
    setError('');
    try { await task(ac.signal); }
    catch (e) {
      if (!ac.signal.aborted) setError((e as Error).message || 'العملية ما اكتملتش. جرّب تاني.');
    } finally {
      if (controller.current === ac) {
        controller.current = null;
        setBusy('');
      }
    }
  }

  async function load(file: File, signal: AbortSignal, saved?: Session) {
    if (/\.(jpe?g|png|webp)$/i.test(file.name)) {
      const converted = await pdfWork([file],'images','','',setBusy);
      file = new File([converted],file.name.replace(/\.[^.]+$/,'.pdf'),{type:'application/pdf'});
    }
    const next = await readDocument(file, signal, setBusy);
    if (signal.aborted) { await next.pdf?.close(); return; }
    const title = next.units.flat().find(text => text.trim())?.trim().slice(0,85);
    const introduction = title ? 'أول نص قريته «'+title+'». ' : 'الملف مصوّر. اختار الصفحة اللي أقرأها مع طلبك. ';
    clearing.current=false;
    setDoc(next);
    setStyle(initialStyle);
    setPage(undefined);
    setCurrent(Math.min(saved?.current ?? 1, next.units.length));
    setPrevious(saved?.previous);
    setVersions(saved?.versions ?? (saved?.previous ? [saved.previous,...versions].slice(0,5) : []));
    setParagraph(1);
    setMessages(saved?.messages ?? [assistant(introduction+'إيه التعديل اللي عايزه؟')]);
    setMessage(saved?.draft ?? '');
    setAttachment(undefined);
    cancelPlan();
  }

  useEffect(() => {
    run('بفتح المحرر…', async signal => {
      if(seed){
        await load(seed.file,signal)
        if(!signal.aborted)setMessage(seed.request)
        return
      }
      const saved: Session | undefined = await storage.then(db => db.get('workspace','last')).catch(() => undefined);
      if (saved && !signal.aborted) await load(saved.file, signal, saved);
    });
    return () => { controller.current?.abort(); };
  }, []);
  useEffect(() => () => { void pdf?.close().catch(() => {}); }, [pdf]);

  useEffect(() => {
    if (!doc) return;
    const session: Session = { versions, draft:message, file: doc.file, previous, current, messages };
    const save = () => !clearing.current && storage.then(db => db.put('workspace',session,'last')).then(() => setStorageWarning(''))
      .catch(() => setStorageWarning('المتصفح مقدرش يحفظ الجلسة. نزّل النسخة قبل الخروج.'));
    const timer = window.setTimeout(save,message ? 450 : 0);
    window.addEventListener('pagehide',save);
    return ()=>{clearTimeout(timer);window.removeEventListener('pagehide',save);};
  }, [doc,previous,current,messages,versions,message]);

  useEffect(() => {
    if (!pdf) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    setPage(undefined);
    Promise.all([renderPage(pdf,unit), document.fonts.load('700 16px Cairo','أسماء Students')])
      .then(([rendered]) => {
        if (!active) return;
        setPage(rendered);
        setStyle(blankPage ? { ...initialStyle,top:9,size:13 } : suggestStyle(rendered));
      }).catch(() => { if (active) setError('تعذّر عرض الصفحة. اختار صفحة تانية.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [pdf,unit,blankPage]);

  useEffect(() => {
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [messages,busy]);

  const layerResult = useMemo(() => {
    if (!plan || !page || !pdf) return {};
    try {
      const layer = drawLayer(page,plan,style,picture);
      return { layer, error: layer.fits ? '' : 'الإضافة خارجة عن حدود الصفحة. ارفعها لفوق أو صغّر حجمها.' };
    } catch (e) { return { error: (e as Error).message }; }
  }, [page, pdf, plan, style, picture]);
  const layer = layerResult.layer;
  let problem = layerResult.error || '';
  if (plan?.action === 'replace') {
    try { replaceParts([lines[plan.paragraph-1] ?? ''],plan.before,plan.text); }
    catch(e) { problem = (e as Error).message; }
  }

  useEffect(() => {
    const target = canvas.current;
    if (!target || !page) return;
    target.width = page.canvas.width;
    target.height = page.canvas.height;
    const ctx = target.getContext('2d')!;
    if (plan?.action !== 'page') ctx.drawImage(page.canvas,0,0);
    if (layer) ctx.drawImage(layer.canvas,0,0,target.width,target.height);
  }, [page,plan,layer]);

  function propose(next: Proposal) {
    if (!doc) return;
    if (next.action === 'page') {
      if (doc.units.length === 150) throw new Error('وصلت للحد الأقصى ١٥٠ صفحة.');

    }
    if (next.action === 'replace' || (!pdf && format !== 'pptx')) {
      if (doc.units[next.unit-1]?.[next.paragraph-1] === undefined)
        throw new Error('اختار الفقرة بنفسك من المعاينة.');
    }
    setError('');
    if (next.action === 'add' && page && next.unit === current) setStyle(suggestStyle(page));
    setPlan(next);
  }

  const pending=useRef(!!seed?.request)
  useEffect(()=>{
    if(pending.current && doc && message && !locked && (!pdf || page)){
      pending.current=false
      ask()
    }
  },[doc,message,locked,page,pdf])
  function ask() {
    if (!doc || !message.trim() || locked) return;
    const request = message.trim();
    run('براجع طلبك…',async signal => {
      const evidence = attachment ? await readFile(attachment,setBusy,signal) : null;
      if (evidence && evidence.text.length > 12000) throw new Error('ارفع الجزء المطلوب من التعليمات فقط، لحد ١٢٠٠٠ حرف.');
      const preview = pdf && page ? await toJpeg(page.canvas,1200) : undefined;
      if (evidence?.warnings.length) throw new Error(evidence.warnings.join(' '));
      const steps: Proposal[] = await api('v6/file-edit',{ batch:true,
        format, current, count: doc.units.length, message: request,
        history: messages.slice(-6).map(m => ((m.user?'Student: ':'Editor: ')+m.text).slice(0,1600)),
        content: contextFor(doc,current), attachment: evidence?.text || '', preview,
      },signal);
      signal.throwIfAborted();
      const response = steps[0];
      if (steps.length>1) setBatch(steps);
      if (!validateProposal(response,doc.format,doc.units.length)) throw new Error('حدّد الصفحة والتعديل بشكل أوضح.');
      if (steps.length===1 && response.action !== 'answer') propose(response);
      const reply = response.action === 'answer'
        ? response.reply || 'ممكن توضّح سؤالك؟'
        : 'ده اقتراح للمعاينة. راجع التعديل، وبعدها اضغط «تطبيق التعديل».';
      setMessages(old => [...old, { user:true, text:request }, assistant(reply)]);
      setMessage('');
      setAttachment(undefined);
    });
  }

  function apply() {
    if (!doc || !plan || problem || locked) return;
    run('بطبّق التعديل على نسخة…', async signal => {
      const blob = pdf && layer && page ? await applyPdf(doc.file,plan,page,layer.canvas)
        : await doc.office?.apply(plan,style);
      if (!blob) throw new Error('استنى لحد ما المعاينة تفتح.');
      const output = new File([blob],doc.file.name,{ type: doc.file.type || blob.type });
      const location = plan.unit + (plan.action === 'page' ? 1 : 0);
      const note = 'طبّقت التعديل على نسخة الملف. '+(picture ? 'أضفت الصورة.' : plan.text.slice(0,350));
      await load(output,signal,{file:output,previous:doc.file,current:location,messages:[...messages,assistant(note)]});
    });
  }

  const upload = <label className="ed-upload">
    <strong>{doc ? 'فتح ملف تاني' : 'اختار ملف من جهازك'}</strong>
    {!doc && <small dir="ltr">PDF · DOCX · PPTX · TXT · MD</small>}
    <input type="file" hidden disabled={locked} accept=".pdf,.docx,.pptx,.txt,.md,.png,.jpg,.jpeg,.webp" onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || (doc && !confirm('فتح ملف تاني هيبدّل الجلسة المحفوظة هنا. نزّلت النسخة اللي محتاجها؟'))) return;
      run('بفتح الملف…',signal => load(file,signal));
    }}/>
  </label>;

  return <main className="ed">
    <header><button onClick={()=>back(doc?.file)}>→ {seed?"للشات":"الرئيسية"}</button><h1>عدّل ملفك</h1>
      {doc && <button className="primary" disabled={locked || !!plan} onClick={() =>
        download(doc.file,doc.file.name.replace(/(\.[^.]+)$/,'-edited$1'))}>تنزيل نسخة ↓</button>}</header>
    {error && <p className="ed-error" role="alert">{error}</p>}
    {storageWarning && <p role="alert">{storageWarning}</p>}
    {busy && <p role="status">{busy} <button onClick={() => controller.current?.abort()}>إيقاف</button></p>}
    {!doc && !busy && <section className="ed-start">
      <h2>إيه الملف اللي عايز تعدّله؟</h2>
      <p>ارفع الملف، اكتب التعديل في الشات، وراجع النتيجة قبل التنزيل.</p>
      {upload}
      <small>PDF لحد ٢٠ ميجا · باقي الملفات لحد ١٥ ميجا</small>
      <small>صور JPG وPNG وWebP بتتحول إلى PDF للتعديل.</small>
      <small>آخر جلسة بتتحفظ على الجهاز ده.</small>
    </section>}
    {doc && <>
      <div className="ed-bar"><bdi>{doc.file.name}</bdi>{upload}
        {!!versions.length && <select aria-label="استرجاع إصدار" value="" disabled={locked||!!plan||!!batch.length} onChange={e=>{
          const file=versions[Number(e.target.value)];
          if(file) run('باسترجع النسخة…',signal=>load(file,signal,{file,previous:doc.file,current,messages:[...messages,assistant('استرجعت الإصدار.')] }));
        }}><option disabled value="">الإصدارات المحفوظة محليًا</option>{versions.map((v,i)=><option key={i} value={i}>قبل {i+1} تعديل · {new Date(v.lastModified).toLocaleString('ar-EG')}</option>)}</select>}
        {previous && <button disabled={locked || !!plan} onClick={() => run('برجّع النسخة…',signal =>
          load(previous,signal,{file:previous,current,messages:[...messages,assistant('رجّعت النسخة السابقة.')]})
        )}>تراجع عن آخر تعديل</button>}
        <button disabled={locked} onClick={() => {
          if (confirm('تمسح الجلسة المحفوظة من الجهاز؟')) run('بمسح الجلسة…',async () => {
            clearing.current=true;
            try {await (await storage).delete('workspace','last');} catch(e){clearing.current=false;throw e;}
            setVersions([]);setMessage('');setMessages([]);
            setDoc(undefined); setPage(undefined); setPrevious(undefined); cancelPlan();
          });
        }}>مسح الجلسة</button>
      </div>
      <div className="ed-grid">
        <section className="ed-chat">
          <div className="ed-history" ref={chat} aria-live="polite">{messages.map((m,i) =>
            <p dir="auto" key={i} className={m.user?'mine':''}>{m.text}</p>)}</div>
          {batch.length ? <div style={{overflow:'auto',maxHeight:'50vh'}}>
            {batch.map((p,i)=><p key={i} dir="auto"><b>{names[doc.format]} {p.unit} · {p.action==='page'?'صفحة جديدة':p.action==='replace'?'استبدال':'إضافة'}</b><br/><del>{p.before}</del> {p.text}</p>)}
            <button disabled={locked} className="primary" onClick={()=>run('بطبّق التعديلات…',async signal=>{
              const file=await applyBatch(doc,batch,signal,setBusy);
              await load(file,signal,{file,previous:doc.file,current,messages:[...messages,assistant('تم تطبيق '+batch.length+' تعديلات.')]});
            })}>تطبيق التعديلات ({batch.length})</button>
            <button disabled={locked} onClick={cancelPlan}>إلغاء</button>
          </div> : !plan ? <>
            <textarea value={message} disabled={locked} maxLength={4000} rows={3} aria-label="طلب التعديل"
              onChange={e => setMessage(e.target.value)} placeholder="مثلاً، ضيف الأسماء من الصورة على الغلاف بنفس الترتيب"/>
            <div className="ed-row">
              <label>＋ تعليمات أو صورة<input type="file" hidden disabled={locked} accept=".jpg,.jpeg,.png,.webp,.pdf,.txt,.docx,.pptx" onChange={e => {
                setAttachment(e.target.files?.[0]); e.target.value='';
              }}/></label>
              <button className="primary" onClick={ask} disabled={locked || !message.trim()}>إرسال ↑</button>
            </div>
            {attachment && <button onClick={() => setAttachment(undefined)}>× {attachment.name}</button>}
            <small>عند الإرسال، الشات بيقرأ مقتطفات الملف والمرفق{pdf?' وصورة الصفحة المختارة':''}.</small>
            <div className="ed-row shortcuts">
              <button disabled={locked} onClick={() => propose(manualPlan('add',current,paragraph))}>＋ إضافة نص</button>
              {pdf ? <>
                <button disabled={locked || doc.units.length >= 150} onClick={() => propose(manualPlan('page',current,1))}>صفحة جديدة</button>
                <label>إدراج صورة<input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={locked} onChange={e => {
                  const file = e.target.files?.[0]; e.target.value='';
                  if (file) run('بجهّز الصورة…',async signal => {
                    const image = new Image();
                    image.src = await toJpeg(file);
                    await image.decode();
                    signal.throwIfAborted();
                    setPicture(image);
                    propose(manualPlan('add',current,1));
                  });
                }}/></label>
              </> : <button disabled={locked || !lines[paragraph-1]} onClick={() => propose(manualPlan('replace',current,paragraph,lines[paragraph-1]))}>تعديل النص المحدد</button>}
            </div>
          </> : <>
            <b>{plan.action === 'page' ? 'صفحة جديدة بعد صفحة '+unit : plan.action === 'replace' ? 'استبدال نص الفقرة '+plan.paragraph : layerMode ? 'إضافة على '+names[doc.format]+' '+unit : 'إضافة بعد الفقرة '+plan.paragraph}</b>
            {plan.action === 'replace' && <label>النص الحالي<textarea dir="auto" value={plan.before} onChange={e=>setPlan({...plan,before:e.target.value})}/></label>}
            {!picture && <textarea dir="auto" aria-label="النص المقترح" rows={5} placeholder="اكتب النص هنا" value={plan.text} onChange={e => setPlan({...plan,text:e.target.value})}/>}
            {layerMode && <>
              <label>المكان من أعلى · {style.top}٪<input dir="ltr" type="range" min="0" max="95" value={style.top} onChange={e=>setStyle({...style,top:+e.target.value})}/></label>
              <div className="ed-row"><label>الحجم <input type="number" min="6" max="48" value={style.size} onChange={e=>setStyle({...style,size:+e.target.value})}/></label>
                {!picture && <label>اللون <input type="color" value={style.color} onChange={e=>setStyle({...style,color:e.target.value})}/></label>}</div>
            </>}
            {problem && <p className="ed-error">{problem}</p>}
            <div className="ed-row">
              <button className="primary" disabled={locked || !!problem || (!picture && !plan.text.trim()) || (layerMode && (style.size<6 || style.size>48)) || (!!pdf && !page)} onClick={apply}>تطبيق التعديل</button>
              <button disabled={locked} onClick={cancelPlan}>إلغاء</button>
            </div>
          </>}
        </section>
        <section className="ed-preview">
          <div className="ed-row"><b>{names[doc.format]} {unit} من {doc.units.length}</b>
            <select aria-label="موضع التعديل" disabled={!!plan || locked} value={unit} onChange={e => {
              setCurrent(+e.target.value); setParagraph(1); setError('');
            }}>{doc.units.map((_,i)=><option value={i+1} key={i}>{names[doc.format]} {i+1}</option>)}</select>
          </div>
          {pdf ? <>
            {loading && <p>بفتح الصفحة…</p>}
            {page && <canvas ref={canvas} aria-label="معاينة الصفحة" onClick={e=>{
              if (!plan) return;
              const box = e.currentTarget.getBoundingClientRect();
              setStyle({...style,top:Math.min(95, Math.round((e.clientY-box.top)/box.height*100))});
            }}/>}
            <small>{plan?'اضغط على الصفحة عشان تختار ارتفاع الإضافة.':'إضافات الـPDF بتظهر كطبقة مرئية فوق الصفحة.'}</small>
          </> : <>
            <small>معاينة نصية · اختار الفقرة بالضغط عليها. راجع التنسيق النهائي في البرنامج الأصلي.</small>
            {!lines.length && doc.format==="pptx" && <p>الشريحة دي مفيهاش نص قابل للتعديل. تقدر تضيف نص فوق الصورة، أو تعدّل المشروع الأصلي.</p>}
            <div className="ed-lines">{lines.map((text,i) =>
              <div key={i}><button dir="auto" disabled={!!plan || locked} aria-pressed={(plan?.paragraph ?? paragraph)===i+1}
                onClick={() => setParagraph(i+1)}>{text || '—'}</button>
                {plan && plan.paragraph===i+1 && !layerMode && <p dir="auto">{plan.action==='replace' ? text.replace(plan.before,()=>plan.text) : plan.text}</p>}</div>)}
              {plan && layerMode && <p dir="auto">{plan.text}</p>}
            </div>
          </>}
        </section>
      </div>
    </>}
  </main>;
}
