import { useMemo, useEffect, useRef, useState } from 'react';
import type { Conversion } from '../routes';
import { download } from '../files';
import { Steps } from '../ui/Steps';
import { pasteRanges, conversionLimits, palettes, type Palette } from './options';
import { convert, formats, outputs, type Format, type Output } from './formats';

const legacy: Record<Conversion, string> = {
  'premium-pdf': 'docx, txt, md', 'pdf-to-word': 'pdf',
  'pdf-to-powerpoint': 'pdf', 'powerpoint-to-file': 'pptx',
};

export default function ConvertPage({ initial,tool, generate, go }: {initial?:File; tool?: Conversion; generate: boolean; go: (path: string) => void }) {
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<'file' | 'text'>(generate?'text':'file');
  const [file, setFile] = useState<File | null>(initial||null);
  const [text, setText] = useState('');
  const [format, setFormat] = useState<Format>();
  const [palette, setPalette] = useState<Palette>('university');
  const [first, setFirst] = useState('1');
  const [last, setLast] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState<Output>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const ext = mode === 'text' ? 'txt' : file?.name.split('.').pop()?.toLowerCase() || '';
  const words=useMemo(()=>text.trim().split(/\s+/).filter(Boolean).length,[text]);
  const [section,setSection]=useState<number>();
  const [totalPages,setTotalPages]=useState(0);
  useEffect(()=>{
    setTotalPages(0);
    if(ext!=='pdf'||!file)return;
    const job=new AbortController();
    void import('./pdf').then(async m=>{
      const pdf=await m.openPdf(file,job.signal);
      if(!job.signal.aborted)setTotalPages(pdf.document.numPages);
      await pdf.close();
    }).catch(()=>{});
    return ()=>job.abort();
  },[file,ext]);
  const oversized=words>conversionLimits.premium.words||text.length>conversionLimits.premium.characters;
  const ranges=useMemo(()=>oversized?pasteRanges(text):[],[oversized,text]);
  const range=section===undefined?undefined:ranges[section];
  const source=useMemo(()=>range?text.slice(range.start,range.end).trim():text,[range,text]);
  const invalid=oversized&&(!range||source.length>conversionLimits.premium.characters);
  const choosePart=oversized&&<div className="convert-list">
    <small>النص طويل. اختار جزء للتنزيل وارجع لاختيار الجزء التالي بعد حفظه.</small>
    {ranges.map((r,i)=><button type="button" key={i} className="convert-option" aria-pressed={section===i} onClick={()=>{setSection(i);setError('')}}>جزء {i+1} من {ranges.length}</button>)}
  </div>;
  const choices = outputs[ext] || [];
  async function run() {
    if (!format || active.current) return;
    const job = new AbortController();
    active.current = job;
    setError(''); setResult(undefined); setProgress('بجهّز الملف…'); setStep(2);
    try {
      const output = await convert({
        file: mode === 'file' ? file : null, text:source, format, palette,
        first: Number(first), last: last ? Number(last) : undefined,
        signal: job.signal, progress: setProgress,
      });
      job.signal.throwIfAborted();
      if(mode==='text'&&range&&section!==undefined){
        output.name=String(section+1).padStart(3,'0')+'-'+output.name;
        output.detail+=' · الجزء '+(section+1)+' من '+ranges.length;
      }
      setResult(output);
    } catch (e) {
      setError(job.signal.aborted ? 'اتلغى التحويل.' : (e as Error).message);
      setStep(1);
    } finally {
      setProgress('');
      active.current = null;
    }
  }
  return <main className="convert-page guided-page" id="main-content">
    <nav className="convert-nav"><a href="/" onClick={e => { e.preventDefault(); go('/'); }}>الرئيسية</a></nav>
    <header className="convert-heading"><h1>{generate?'Generate File · إنشاء ملف':'حوّل ملف'}</h1></header>
    <section className="convert-panel guided-panel">
      {!generate && <Steps titles={['المحتوى', 'الصيغة', 'التنزيل']} current={step} />}
      {!generate && step > 0 && <p className="guided-summary"><bdi>{mode === 'text' ? 'نص مكتوب' : file?.name}</bdi> <button disabled={!!progress} onClick={() => { setStep(0); setError(''); }}>تعديل</button></p>}
      {generate && step!==2 && <>
        <h2>عايز الملف بأي صيغة؟</h2>
        <div className="convert-list">{choices.map(choice=><button type="button" className="convert-option" key={choice} aria-pressed={format===choice} onClick={()=>{setFormat(choice);setError('')}}>
          <strong>{choice==='word-text'?'Word':choice==='pptx'?'PowerPoint':'PDF'}</strong>
          <span>{choice==='pptx'?'شرائح قابلة للتعديل من النص بالترتيب، 200 شريحة لكل جزء':choice==='word-text'?'نص منسّق قابل للتعديل':formats[choice][1]}</span>
        </button>)}</div>
        {format && <>
          <label>الصق المحتوى<textarea rows={9} dir="auto" value={text} onChange={e=>{setText(e.target.value);setSection(undefined)}} /></label>
          <small>{words} / 100000 كلمة · {text.length} / 800000 حرف</small>
          <small>Word حتى 100 ألف كلمة · PDF كل 200 صفحة · PowerPoint كل 200 شريحة. الأجزاء المتعددة بتتنزّل في ZIP مرتب.</small>
          {choosePart}
          <button className="primary" disabled={invalid||!words} onClick={run}>إنشاء الملف</button>
        </>}
      </>}
      {!generate && step === 0 && <>
        <h2>ارفع الملف اللي معاك</h2>
        <div className="convert-switch">
          <button aria-pressed={mode === 'file'} onClick={() => { setMode('file'); setError(''); }}>ارفع ملف</button>
          <button aria-pressed={mode === 'text'} onClick={() => { setMode('text'); setError(''); }}>الصق نص</button>
        </div>
        {mode === 'file' ? <>
          <label className="upload-btn guided-upload">اختار ملف<input type="file" accept=".pdf,.pptx,.docx,.txt,.md" onChange={e => {
            const picked = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!picked) return;
            const type = picked.name.split('.').pop()?.toLowerCase() || '';
            const supported = Object.hasOwn(outputs, type);
            const bytes = type === 'pdf' ? conversionLimits.pdf.bytes : conversionLimits.premium.bytes;
            const message = !supported ? 'الصيغ المتاحة PDF وPowerPoint وWord وTXT وMarkdown.' : (!picked.size || picked.size > bytes) ? 'اختار ملف فيه محتوى بحجم لحد ' + bytes / 1048576 + ' ميجا.' : '';
            setFile(message ? null : picked); setError(message);
          }} /></label>
          <small>{file ? <bdi>{file.name}</bdi> : (tool ? 'النوع المقترح ' + legacy[tool] : 'PDF حتى 60 ميجا · PPTX وDOCX وTXT وMD حتى 50 ميجا')}</small>
        </> : <label>النص<textarea dir="auto" rows={7}  value={text} onChange={e => {setText(e.target.value);setSection(undefined)}} /></label>}
        {mode==='text'&&choosePart}
        <button className="primary" disabled={mode === 'file' ? !file : !text.trim()} onClick={() => {
          if(mode==='text'&&invalid){setError('الحد 100000 كلمة أو 800000 حرف.');return}
          setFormat(undefined); setFirst('1'); setLast(''); setError(''); setStep(1);
        }}>التالي</button>
      </>}
      {!generate && step === 1 && <>
        <h2>تحوّله لإيه؟</h2>
        {mode==='text'&&choosePart}
        {totalPages>0&&<p>{totalPages} صفحة · التحويل على دفعات تلقائية للملفات الكبيرة.</p>}
        {totalPages>500&&<div className="convert-list">
          <small>اختار نطاق للتنزيل، وبعد حفظه ارجع للنطاق التالي.</small>
          {Array.from({length:Math.ceil(totalPages/500)},(_,i)=>{
            const a=String(i*500+1),b=String(Math.min(totalPages,(i+1)*500));
            return <button className="convert-option" key={i} aria-pressed={first===a&&last===b} onClick={()=>{setFirst(a);setLast(b);setError('')}}>من {a} إلى {b}</button>
          })}
        </div>}
        <div className="convert-list">{choices.map(choice =>
          <button className="convert-option" key={choice} aria-pressed={format === choice} onClick={() => { setFormat(choice); setError(''); }}>
            <strong>{formats[choice][0]}</strong><span>{choice==='pptx'&&['txt','md'].includes(ext)?'شرائح نصية قابلة للتعديل':formats[choice][1]}</span>
          </button>
        )}</div>
        {format === 'pdf' && <label>التصميم<select value={palette} onChange={e => setPalette(e.target.value as Palette)}>
          {Object.entries(palettes).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
        </select></label>}
        {(ext === 'pdf' || (ext==='pptx' && (format==='png'||format==='jpg'))) && format && <details className="cover-box">
          <summary>اختيار صفحات محددة</summary>
          <p>الحد {ext==='pptx'?'٣٠٠ شريحة محليًا للعروض البسيطة':'٥٠٠ صفحة في المرة مع تقسيم تلقائي'}.</p>
          <div className="convert-fields">
            <label>من صفحة<input type="number" min={1} value={first} onChange={e => setFirst(e.target.value)} /></label>
            <label>إلى صفحة<input type="number" min={1} value={last} onChange={e => setLast(e.target.value)} /></label>
          </div>
        </details>}
        <button className="primary" disabled={!format||(mode==="text"&&invalid)||(totalPages>500&& !last && Number(first)<=totalPages-500)} onClick={() => void run()}>حوّل الملف</button>
      </>}
      {step === 2 && (result ? <>
        <h2>الملف جاهز</h2>
        <p><bdi>{result.name}</bdi> · {result.detail}</p>
        <button className="primary" onClick={() => download(result.blob, result.name)}>نزّل الملف</button>
        <button className="ghost" onClick={() => setStep(1)}>{range||totalPages>500?'اختار الجزء التالي أو صيغة تانية':'اختار صيغة تانية'}</button>
      </> : <div className="convert-progress"><p role="status">{progress}</p><button className="ghost" onClick={() => active.current?.abort()}>إلغاء</button></div>)}
      {error && <p className="convert-error" role="alert">{error}</p>}
    </section>
  </main>;
}
