import { useEffect, useState } from 'react';
import { api } from '../store';
import { toJpeg } from './readFile';
import { curatedVisuals } from './curatedVisuals';

export type PickedImage = { data: string; credit: string; width: number; height: number; title?: string };

type Item = { thumb: string; full: string; title: string; credit: string; license: string; source: string; page: string };

/** Loads any image URL (data/svg/png) into a JPEG data URL with its size. */
async function normalise(url: string): Promise<PickedImage & { credit: '' }> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('مقدرتش أفتح الصورة.')); img.src = url; });
  const w = img.naturalWidth || 800, h = img.naturalHeight || 600;
  const canvas = document.createElement('canvas');
  const k = Math.min(1, 1600 / Math.max(w, h));
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { data: await toJpeg(canvas), credit: '', width: canvas.width, height: canvas.height };
}

/**
 * Student-controlled image choice: search licensed libraries (Wikimedia Commons + Openverse),
 * upload their own picture, or choose no image.
 */
export function ImagePicker({ query, title, onPick, close, allowNone = true, recommendation, autoSearch = true, reverseEnabled = true }: { query: string; title: string; onPick: (img: PickedImage | null) => void; close: () => void; allowNone?: boolean; recommendation?: string; autoSearch?: boolean; reverseEnabled?: boolean }) {
  const [q, setQ] = useState(query);
  const [items, setItems] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [matches, setMatches] = useState<{ url: string; title: string }[] | null>(null);
  const search = async (text: string) => {
    if (text.trim().length < 2) return;
    setItems(null); setErr(''); setBusy('بدوّر…');
    const local = curatedVisuals(text);
    if (local.length) setItems(local);
    try { const r = await api('v6/images/search', { query: text.trim().slice(0, 110) }); setItems([...local, ...(r.results || [])]); if (!local.length && !r.results?.length) setErr('ملقيتش صور مناسبة. عدّل البحث أو ارفع صورة.'); }
    catch (e) { setErr((e as Error).message); setItems(local); }
    setBusy('');
  };
  useEffect(() => { if (autoSearch && query.trim().length >= 2) search(query); else setItems([]); }, []);
  const choose = async (it: Item) => {
    setBusy('بنزّل الصورة…');
    try {
      const url = it.full.startsWith('/medical-visuals/') ? it.full : (await api('v6/images/fetch', { url: it.full })).data;
      const img = await normalise(url);
      onPick({ ...img, credit: it.credit, title: it.title });
      close();
    } catch (e) { setErr((e as Error).message); }
    setBusy('');
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy('بجهز صورتك…');
    const url = URL.createObjectURL(f);
    try { const img = await normalise(url); onPick({ ...img, title: f.name.replace(/\.[^.]+$/, '') }); close(); }
    catch (e) { setErr((e as Error).message); }
    finally { URL.revokeObjectURL(url); }
    setBusy('');
  };
  const reverse = async (file?: File) => {
    if (!file || busy) return;
    setBusy('بدوّر على مصدر الصورة…'); setErr(''); setMatches(null);
    try {
      const image = await toJpeg(file, 900, 0.78);
      const result = await api('v6/images/reverse', { content: image.split(',')[1] });
      setMatches(result.results);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  };
  return (
    <div className="sheet-bg" onClick={close}>
      <div className="sheet picker" onClick={e => e.stopPropagation()} dir="rtl">
        <div className="sheet-hd"><b>🖼️ {title}</b><button className="icon-btn" onClick={close} aria-label="إغلاق">✕</button></div>
        <div className="sheet-body">
          {recommendation && <p className="hint"><strong>الموصى به للشريحة</strong><br />{recommendation}</p>}
          <form className="pick-search" onSubmit={e => { e.preventDefault(); search(q); }}>
            <input dir="auto" value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث بالإنجليزي: shoulder anatomy" />
            <button className="primary">بحث</button>
          </form>
          <div className="pick-actions">
            <a className="ghost" href={'https://www.google.com/search?udm=2&q=' + encodeURIComponent(q.trim())} target="_blank" rel="noopener noreferrer">Google Images</a>
            <a className="ghost" href="https://lens.google.com/" target="_blank" rel="noopener noreferrer">البحث بصورة في Google Lens</a>
            <label className="ghost">📷 صورة من موبايلك<input type="file" accept="image/*" onChange={e => upload(e.target.files?.[0])} /></label>
            {allowNone && <button className="ghost" onClick={() => { onPick(null); close(); }}>🚫 من غير صورة</button>}
          </div>
          {reverseEnabled && <details>
            <summary>البحث عن مصدر صورة داخل التطبيق</summary>
            <p className="hint">الصورة اللي تختارها هنا بتتبعت لـGoogle Cloud Vision للبحث عن صفحات فيها صور مشابهة.</p>
            <label className="ghost">اختار صورة للبحث<input type="file" accept="image/*" disabled={!!busy} onChange={event => { void reverse(event.target.files?.[0]); event.target.value = ''; }} /></label>
            {matches && (matches.length ? <ul>{matches.map((item, i) => <li key={i}><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a></li>)}</ul> : <p>مفيش صفحات مطابقة اتلاقت.</p>)}
          </details>}
          {busy && <p className="hint">⏳ {busy}</p>}
          {err && <p className="hint">{err}</p>}
          {!items && <div className="pick-grid">{Array.from({ length: 6 }, (_, i) => <span key={i} className="pick-ph" />)}</div>}
          {items && items.length > 0 && <div className="pick-grid">{items.map((it, i) => (
            <div key={i}><button className="pick-item" onClick={() => choose(it)} disabled={!!busy} title={it.credit}>
              <img src={it.thumb} alt={it.title} loading="lazy" referrerPolicy="no-referrer" onError={e => { const b = (e.currentTarget.closest('button') as HTMLElement | null); if (b) b.style.display = 'none'; }} />
              <small>{it.source} · {it.license}</small>
            </button>{/^https:\/\//i.test(it.page) && <a href={it.page} target="_blank" rel="noopener noreferrer">المصدر والترخيص</a>}</div>
          ))}</div>}
          <p className="hint">في Lens اختار الصورة من جهازك عشان تدور على مصدرها. قبل إدراج صورة من Google، راجع ترخيصها في موقعها. مصادر المكتبات المرخّصة بتظهر تحت الصور اللي تختارها منها.</p>
        </div>
      </div>
    </div>
  );
}
