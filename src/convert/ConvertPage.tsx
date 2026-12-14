import { useEffect, useRef, useState } from 'react';
import type { Conversion } from '../routes';
import { download } from '../files';
import { Steps } from '../ui/Steps';
import { conversionLimits, palettes, type Palette } from './options';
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
  const words=text.trim().split(/\s+/).filter(Boolean).length;
  const invalid=words>12000||text.length>90000;
  const choices = outputs[ext] || [];
  async function run() {
    if (!format || active.current) return;
    const job = new AbortController();
    active.current = job;
    setError(''); setResult(undefined); setProgress('بجهّز الملف…'); setStep(2);
    try {
      const output = await convert({
        file: mode === 'file' ? file : null, text, format, palette,
        first: Number(first), last: last ? Number(last) : undefined,
        signal: job.signal, progress: setProgress,
      });
      job.signal.throwIfAborted();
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
          <span>{choice==='pptx'?'شرائح قابلة للتعديل من النص بالترتيب، لحد 50 شريحة':choice==='word-text'?'نص منسّق قابل للتعديل':formats[choice][1]}</span>
        </button>)}</div>
        {format && <>
          <label>الصق المحتوى<textarea rows={9} dir="auto" value={text} onChange={e=>setText(e.target.value)} /></label>
          <small>{words} / 12000 كلمة · {text.length} / 90000 حرف</small>
          {invalid&&<p role="alert">قسّم النص لأجزاء أصغر.</p>}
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
          <small>{file ? <bdi>{file.name}</bdi> : (tool ? 'النوع المقترح ' + legacy[tool] : 'PDF · PPTX · DOCX · TXT · MD')}</small>
        </> : <label>النص<textarea dir="auto" rows={7}  value={text} onChange={e => setText(e.target.value)} /></label>}
        <button className="primary" disabled={mode === 'file' ? !file : !text.trim()} onClick={() => {
          if(mode==='text'&&invalid){setError('الحد 12000 كلمة أو 90000 حرف.');return}
          setFormat(undefined); setFirst('1'); setLast(''); setError(''); setStep(1);
        }}>التالي</button>
      </>}
      {!generate && step === 1 && <>
        <h2>تحوّله لإيه؟</h2>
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
          <p>الحد {format === 'pptx' ? '٥٠ صفحة للنطاق أو ١٠٠ للملف الكامل' : ext==='pptx'?'١٠٠ شريحة':'٣٠ صفحة'}.</p>
          <div className="convert-fields">
            <label>من صفحة<input type="number" min={1} value={first} onChange={e => setFirst(e.target.value)} /></label>
            <label>إلى صفحة<input type="number" min={1} value={last} onChange={e => setLast(e.target.value)} /></label>
          </div>
        </details>}
        <button className="primary" disabled={!format} onClick={() => void run()}>حوّل الملف</button>
      </>}
      {step === 2 && (result ? <>
        <h2>الملف جاهز</h2>
        <p><bdi>{result.name}</bdi> · {result.detail}</p>
        <button className="primary" onClick={() => download(result.blob, result.name)}>نزّل الملف</button>
        <button className="ghost" onClick={() => setStep(1)}>اختار صيغة تانية</button>
      </> : <div className="convert-progress"><p role="status">{progress}</p><button className="ghost" onClick={() => active.current?.abort()}>إلغاء</button></div>)}
      {error && <p className="convert-error" role="alert">{error}</p>}
    </section>
  </main>;
}
