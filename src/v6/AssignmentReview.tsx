import { useState } from 'react';
import { extract } from '../files';
import { Steps } from '../ui/Steps';
import { api } from '../store';

type ReviewItem = {
  requirement: string;
  status: 'met' | 'partial' | 'missing' | 'uncertain';
  evidence: string;
  location: string;
  suggestion: string;
};
const labels = { met: 'متحقق', partial: 'متحقق جزئيًا', missing: 'غير موجود في النص', uncertain: 'تعذّر التحقق' };

export function AssignmentReview() {
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<'file' | 'text'>();
  const [names, setNames] = useState({ instructions: '', draft: '' });
  const [partialBrief, setPartialBrief] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [draft, setDraft] = useState('');
  const [result, setResult] = useState<ReviewItem[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function load(file: File, field: 'instructions' | 'draft') {
    setNames(previous => ({ ...previous, [field]: '' }));
    if (field === 'draft') { setDraft(''); setWarnings([]); }
    else { setInstructions(''); setPartialBrief(false); }
    setBusy('بقرا الملف…'); setError(''); setResult(null);
    try {
      const input = await extract(file, 'instructions', false, setBusy, new AbortController().signal, 50);
      const limit = field === 'draft' ? 32000 : 6500;
      if (input.text.length > limit) throw new Error('النص أطول من حد المراجعة. الصق الجزء المطلوب أو اختار ملف أقصر.');
      setNames(previous => ({ ...previous, [field]: file.name }));
      if (field === 'draft') { setDraft(input.text); setWarnings(input.warnings); }
      else { setInstructions(input.text); setPartialBrief(input.warnings.length > 0); }
      if (field === 'instructions' && input.warnings.length) setError('راجع النص المقروء من التعليمات. ممكن يكون فيه صفحات نصها غير قابل للاستخراج.');
    } catch {
      setError('مقدرناش نقرا الملف كامل. لو هو سكانر أو ملف طويل، الصق النص المطلوب للمراجعة.');
    } finally { setBusy(''); }
  }
  async function review() {
    if (busy || instructions.trim().length < 3 || draft.trim().length < 10) return;
    setBusy('براجع شروط الدكتور…'); setResult(null); setError('');
    try {
      const checked = await api('v6/assignment/review', { instructions: instructions.trim(), draft: draft.trim(), incomplete: warnings.length > 0 || partialBrief });
      setResult(checked.items); setStep(2);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }
  function picker(field: 'instructions' | 'draft', label: string) {
    return <label className="upload-btn guided-upload">{label}<input type="file" accept={field === 'draft' ? '.pdf,.docx,.pptx,.txt' : '.pdf,.docx,.txt'} onChange={e => {
      const file = e.currentTarget.files?.[0];
      e.currentTarget.value = '';
      if (file) void load(file, field);
    }} /></label>;
  }
  return <section className="convert-panel guided-panel">
    <Steps titles={['التعليمات', 'شغلك', 'النتيجة']} current={step} />
    {step > 0 && <p className="guided-summary"><bdi>{names.instructions || 'تعليمات مكتوبة'}</bdi> <button type="button" disabled={!!busy} onClick={() => setStep(0)}>تعديل</button></p>}
    <fieldset disabled={!!busy}>
      {step === 0 && <>
        <legend>تعليمات الدكتور</legend>
        <div className="convert-switch">
          <button type="button" aria-pressed={mode === 'file'} onClick={() => { setMode('file'); setError(''); }}>ارفع التعليمات</button>
          <button type="button" aria-pressed={mode === 'text'} onClick={() => { setMode('text'); setError(''); }}>اكتب التعليمات</button>
        </div>
        {mode === 'file' && <>{picker('instructions', 'اختار ملف التعليمات')}{names.instructions && <p dir="auto">{names.instructions}</p>}</>}
        {mode === 'text' && <label>تعليمات الدكتور<textarea rows={4} maxLength={6500} dir="auto" value={instructions} onChange={e => {
          setInstructions(e.target.value); setPartialBrief(false); setNames(old => ({ ...old, instructions: '' }));
        }} /></label>}
        <button type="button" className="primary" disabled={instructions.trim().length < 3 || !mode || (mode === 'file' && !names.instructions)} onClick={() => setStep(1)}>التالي</button>
      </>}
      {step === 1 && <>
        <legend>ارفع الشغل اللي عملته</legend>
        {picker('draft', 'اختار ملف شغلك')}
        {names.draft && <p dir="auto">{names.draft}</p>}
        <button type="button" className="primary" disabled={draft.trim().length < 10} onClick={() => void review()}>قارن الشغل بالتعليمات</button>
      </>}
    </fieldset>
    {warnings.length > 0 && step > 0 && <p className="convert-note">المراجعة تخص الأجزاء اللي قدرنا نقراها من الملف.</p>}
    {busy && <p role="status">{busy}</p>}
    {error && <p role="alert">{error}</p>}
    {step === 2 && result && <>
      <p className="guided-summary"><bdi>{names.draft}</bdi> <button type="button" onClick={() => setStep(1)}>تغيير الملف</button></p>
      <h2>نتيجة المقارنة</h2>
      {result.length ? <ol className="review-results">{result.map((item, i) => <li key={i}>
        <strong dir="auto">{item.requirement}</strong><span className={'review-status ' + item.status}>{labels[item.status]}</span>
        {item.evidence && <blockquote dir="auto">{item.evidence}{item.location && <small> · {item.location}</small>}</blockquote>}
        {item.suggestion && <p dir="auto">{item.suggestion}</p>}
      </li>)}</ol> : <p>اكتب كل شرط من شروط الدكتور في سطر وجرب تاني.</p>}
    </>}
  </section>;
}
