import { useState } from 'react';
import { extract } from '../files';
import { api } from '../store';

type ReviewItem = {
  requirement: string;
  status: 'met' | 'partial' | 'missing' | 'uncertain';
  evidence: string;
  location: string;
  suggestion: string;
};
const labels = { met: 'متحقق', partial: 'متحقق جزئيًا', missing: 'غير موجود في النص', uncertain: 'محتاج مراجعة' };

export function AssignmentReview() {
  const [instructions, setInstructions] = useState('');
  const [draft, setDraft] = useState('');
  const [result, setResult] = useState<ReviewItem[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function load(file: File, field: 'instructions' | 'draft') {
    setBusy('بقرا الملف…'); setError(''); setResult(null);
    try {
      const input = await extract(file, 'instructions', false, setBusy, new AbortController().signal, 50);
      const limit = field === 'draft' ? 32000 : 6500;
      if (input.text.length > limit) throw new Error('النص أطول من حد المراجعة. الصق الجزء المطلوب أو اختار ملف أقصر.');
      if (field === 'draft') { setDraft(input.text); setWarnings(input.warnings); }
      else setInstructions(input.text);
      if (field === 'instructions' && input.warnings.length) setError('راجع النص المقروء من التعليمات. ممكن يكون فيه صفحات نصها غير قابل للاستخراج.');
    } catch {
      setError('مقدرناش نقرا الملف كامل. لو هو سكانر أو ملف طويل، الصق النص المطلوب للمراجعة.');
    } finally { setBusy(''); }
  }
  async function review() {
    if (busy || instructions.trim().length < 3 || draft.trim().length < 10) return;
    setBusy('براجع شروط الدكتور…'); setResult(null); setError('');
    try {
      const checked = await api('v6/assignment/review', { instructions: instructions.trim(), draft: draft.trim(), incomplete: warnings.length > 0 });
      setResult(checked.items);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }
  return <details className="convert-panel" style={{ maxWidth: 860, margin: '16px auto' }}>
    <summary><strong>راجع شغلي قبل التسليم</strong></summary>
    <p>قارن المسودة بتعليمات الدكتور وشوف الدليل والتعديل المطلوب لكل شرط.</p>
    <fieldset disabled={!!busy}>
      <label>تعليمات الدكتور<textarea rows={4} maxLength={6500} dir="auto" value={instructions} onChange={e => { setInstructions(e.target.value); setResult(null); }} /></label>
      <label>أو ارفع التعليمات<input type="file" accept=".pdf,.docx,.txt" onChange={e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void load(f, 'instructions'); }} /></label>
      <label>المسودة<textarea rows={6} maxLength={32000} dir="auto" value={draft} onChange={e => { setDraft(e.target.value); setWarnings([]); setResult(null); }} /></label>
      <label>أو ارفع المسودة<input type="file" accept=".pdf,.docx,.pptx,.txt" onChange={e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void load(f, 'draft'); }} /></label>
      <button type="button" className="primary" disabled={instructions.trim().length < 3 || draft.trim().length < 10} onClick={() => void review()}>راجع المسودة</button>
    </fieldset>
    {warnings.length > 0 && <p className="convert-note">في أجزاء نصها ما اتقراش. النتيجة تخص النص المتاح.</p>}
    {busy && <p role="status">{busy}</p>}
    {error && <p role="alert">{error}</p>}
    {result && (result.length ? <ol aria-label="نتيجة المراجعة">{result.map((item, i) => <li key={i}>
      <strong dir="auto">{item.requirement}</strong> · {labels[item.status]}
      {item.evidence && <blockquote dir="auto">{item.evidence}{item.location && <small> · {item.location}</small>}</blockquote>}
      {item.suggestion && <p dir="auto">{item.suggestion}</p>}
    </li>)}</ol> : <p>ملقيناش شروط واضحة قابلة للمراجعة. اكتب كل شرط في سطر وجرب تاني.</p>)}
    <small>المراجعة بتقارن النص بالتعليمات. التنسيق والصور والمراجع تحتاج مراجعة منفصلة.</small>
  </details>;
}
