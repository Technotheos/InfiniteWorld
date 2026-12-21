import { useEffect, useState } from 'react';
import { encodeWav } from '../exportWav';
import { getLive, LOG_SECONDS } from './live';

/** The audio logger: the last 60 seconds of what the master played, so a happy accident can be saved without Record. */
export function LoggerPanel({ boarded }: { boarded: boolean }) {
  const [secs, setSecs] = useState(0);
  const [note, setNote] = useState('');
  const live = getLive();
  useEffect(() => {
    const t = window.setInterval(() => setSecs(getLive()?.ring.seconds ?? 0), 400);
    return () => clearInterval(t);
  }, []);

  const save = (seconds: number) => {
    const l = getLive();
    if (!l) return;
    const [a, b] = l.ring.snapshot(seconds);
    if (a.length < 1024) return setNote('Nothing captured yet. Play something first.');
    const blob = encodeWav([a, b], l.ring.fs, 24);
    const url = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = url;
    el.download = `infinite-world-capture-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.wav`;
    el.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setNote(`Saved ${(a.length / l.ring.fs).toFixed(1)} s as a 24-bit WAV.`);
  };

  return (
    <div className="dw-logger">
      <p className="dw-note-inline">Always listening to your master output (what you hear, including the jam keys), and kept only in this tab. Nothing is uploaded.</p>
      <div className="dw-logbar" role="progressbar" aria-valuemin={0} aria-valuemax={LOG_SECONDS} aria-valuenow={Math.round(secs)} aria-label="Seconds captured">
        <b style={{ width: `${(Math.min(secs, LOG_SECONDS) / LOG_SECONDS) * 100}%` }} />
        <span>{secs.toFixed(0)} / {LOG_SECONDS} s</span>
      </div>
      <div className="dw-logbtns">
        {[15, 30, 60].map((n) => <button key={n} type="button" className="dw-chip on" disabled={!boarded || secs < 1} onClick={() => save(n)}>Save last {n} s</button>)}
        <button type="button" className="dw-chip" disabled={!live} onClick={() => { live?.ring.clear(); setSecs(0); setNote('Cleared.'); }}>Clear</button>
      </div>
      {note && <p className="dw-note-inline" role="status">{note}</p>}
      {live && !live.loggerWorklet && <p className="dw-note warn">Using the older capture method, since this browser lacks AudioWorklets.</p>}
    </div>
  );
}
