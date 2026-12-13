import { useEffect, useState } from 'react';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { V6Project } from './types';

type Props = { projects: V6Project[]; restore: (projects: V6Project[]) => void };

export function CloudBackup({ projects, restore }: Props) {
  const [client, setClient] = useState<SupabaseClient>();
  const [user, setUser] = useState<User>();
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState('');
  const [copies, setCopies] = useState<{ id: string; title: string; updated_at: string }[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/config', { signal: controller.signal }).then(r => r.json()).then(config => {
      if (config.supabaseUrl && config.supabaseKey && !controller.signal.aborted)
        setClient(createClient(config.supabaseUrl, config.supabaseKey, { auth: { storageKey: 'homework-backup' } }));
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_, session) => {
      setUser(session?.user);
      if (!session) setCopies([]);
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try { await task(); }
    catch { setMessage('تعذّر الاتصال بالحساب. جرّب تاني أو نزّل نسخة على جهازك.'); }
    finally { setBusy(false); }
  }

  if (!client) return null;
  const project = projects.find(p => p.id === selected);
  async function refresh() {
    if (!client || !user) return;
    const { data, error } = await client.from('mia_projects').select('id,title,updated_at')
      .eq('user_id', user.id).eq('tool', 'v6-backup').order('updated_at', { ascending: false }).limit(50);
    if (error) throw error;
    setCopies(data);
    setMessage(data.length ? 'اختار نسخة لاسترجاعها على الجهاز ده.' : 'لسه مفيش نسخ محفوظة في الحساب.');
  }

  return <details className="convert-panel">
    <summary>نسخ احتياطية في حسابي</summary>
    <fieldset disabled={busy} style={{ border: 0, display: 'grid', gap: 12 }}>
      {!user ? <>
        <input aria-label="البريد الإلكتروني" type="email" dir="ltr" value={email} placeholder="Email" onChange={e => setEmail(e.target.value)} />
        <button disabled={!email.trim()} onClick={() => run(async () => {
          const { error } = await client.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: location.origin + '/files' } });
          if (error) throw error;
          setMessage('افتح رابط الدخول اللي اتبعت على إيميلك.');
        })}>ابعت رابط دخول</button>
      </> : <>
        <span dir="ltr">{user.email}</span>
        <select aria-label="المشروع المراد حفظه" value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">اختار بحث أو عرض</option>
          {projects.filter(p => p.status !== 'working').map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        <button disabled={!project || project.status === 'working'} onClick={() => run(async () => {
          if (!project) return;
          const { error } = await client.from('mia_projects').insert({
            id: crypto.randomUUID(), user_id: user.id, title: project.title, tool: 'v6-backup', payload: project,
          });
          if (error) throw error;
          setMessage('اتحفظت نسخة جديدة في حسابك.');
        })}>احفظ نسخة بالمحادثة والصور</button>
        <button onClick={() => run(refresh)}>اعرض آخر ٥٠ نسخة</button>
        {copies.map(copy => <button key={copy.id} onClick={() => run(async () => {
          const { data, error } = await client.from('mia_projects').select('payload').eq('tool','v6-backup')
            .eq('user_id',user.id).eq('id',copy.id).single();
          if (error || !data?.payload?.id || !Array.isArray(data.payload.messages)) throw error;
          restore([{ ...data.payload, id: crypto.randomUUID(), updatedAt: new Date().toISOString() }]);
          setMessage('أضفت نسخة مستقلة إلى ملفاتي على الجهاز ده.');
        })}>{copy.title} · {new Date(copy.updated_at).toLocaleString('ar-EG')}</button>)}
        <button onClick={() => run(async () => {
          const { error } = await client.auth.signOut({ scope: 'local' });
          if (error) throw error;
        })}>خروج من الحساب</button>
      </>}
    </fieldset>
    <p role="status">{busy ? 'لحظة…' : message}</p>
  </details>;
}
