import { useEffect, useRef, useState } from 'react';
import { api } from '../store';

const seconds = 90;
const sampleRate = 16000;

async function encode(file: Blob) {
  const context = new AudioContext();
  let audio: AudioBuffer;
  try { audio = await context.decodeAudioData(await file.arrayBuffer()); }
  finally { await context.close(); }
  if (audio.duration < 0.5 || audio.duration > seconds) throw new Error('اختار تسجيل مدته من ثانية لحد ٩٠ ثانية.');
  const length = Math.floor(audio.duration * sampleRate);
  const offline = new OfflineAudioContext(1, length, sampleRate);
  const source = offline.createBufferSource();
  source.buffer = audio;
  source.connect(offline.destination);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0);
  const wav = new DataView(new ArrayBuffer(44 + 2 * samples.length));
  for (const [offset, tag] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const)
    [...tag].forEach((char, i) => wav.setUint8(offset + i, char.charCodeAt(0)));
  for (const [offset, value] of [[4, wav.byteLength - 8], [16, 16], [24, sampleRate], [28, 2 * sampleRate], [40, 2 * samples.length]])
    wav.setUint32(offset, value, true);
  for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) wav.setUint16(offset, value, true);
  samples.forEach((sample, i) => wav.setInt16(44 + 2 * i, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true));
  const bytes = new Uint8Array(wav.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export function BriefAudio({ onText, onBusy }: { onText: (text: string) => void; onBusy: (busy: boolean) => void }) {
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<Blob>();
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const job = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
      job.current?.abort();
      recorder.current?.stream.getTracks().forEach(track => track.stop());
      onBusy(false);
    };
  }, [onBusy]);

  async function record() {
    setError(''); setBusy(true); onBusy(true);
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) { stream.getTracks().forEach(track => track.stop()); return; }
      const active = new MediaRecorder(stream);
      recorder.current = active;
      const chunks: Blob[] = [];
      active.ondataavailable = event => chunks.push(event.data);
      active.onstop = () => {
        window.clearTimeout(timer.current);
        active.stream.getTracks().forEach(track => track.stop());
        recorder.current = null;
        if (alive.current) {
          setRecording(false); onBusy(false);
          setFile(new Blob(chunks, { type: active.mimeType })); setTranscript('');
        }
      };
      active.start();
      setRecording(true);
      timer.current = window.setTimeout(() => { if (active.state === 'recording') active.stop(); }, 88_000);
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      if (alive.current) { setError('مقدرناش نفتح الميكروفون. تقدر ترفع التسجيل من جهازك.'); onBusy(false); }
    } finally { if (alive.current) setBusy(false); }
  }

  async function transcribe() {
    if (!file || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true); onBusy(true); setError('');
    try {
      const audio = await encode(file);
      controller.signal.throwIfAborted();
      const output = await api('v6/research/transcribe', { audio }, controller.signal);
      setTranscript(output.text);
    } catch (err) { if (!controller.signal.aborted) setError((err as Error).message || 'تعذّر تفريغ التسجيل.'); }
    finally {
      job.current = null;
      if (alive.current) { setBusy(false); onBusy(false); }
    }
  }
  return <details className="cover-box">
    <summary>تعليمات بصوت</summary>
    <p>سجّل أو ارفع صوت لحد ٩٠ ثانية، وبعد التفريغ راجع النص وأضفه للتعليمات.</p>
    <button type="button" className="ghost" disabled={busy} onClick={() => recording ? recorder.current?.stop() : void record()}>{recording ? 'وقّف التسجيل' : 'سجّل صوت'}</button>
    <label className="upload-btn guided-upload">ارفع تسجيل<input type="file" accept="audio/*,.m4a,.webm" disabled={busy || recording} onChange={e => {
      const audio = e.currentTarget.files?.[0]; e.currentTarget.value = '';
      if (!audio) return;
      setTranscript('');
      if (audio.size > 15_000_000) { setFile(undefined); setError('التسجيل لازم يكون أقل من ١٥ ميجا.'); return; }
      setFile(audio); setError('');
    }} /></label>
    {file && <button type="button" className="ghost" disabled={busy || recording} onClick={() => void transcribe()}>فرّغ التسجيل</button>}
    {busy && <p role="status">بجهّز التسجيل…</p>}
    {error && <p role="alert">{error}</p>}
    {transcript && <>
      <label>راجع النص المفرّغ<textarea rows={4} dir="auto" maxLength={5000} value={transcript} onChange={e => setTranscript(e.target.value)} /></label>
      <button type="button" className="ghost" onClick={() => { onText(transcript.trim()); setTranscript(''); setFile(undefined); }}>ضيف النص للتعليمات</button>
    </>}
  </details>;
}
