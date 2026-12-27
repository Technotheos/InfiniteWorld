import { useEffect, useRef, useState } from 'react';
import { GuideLink } from './Guide';
import { ShareSong } from './ShareSong';
import { Menu } from './Menu';
import { kitStatus, type Engine } from './audio';
import { channelsWithContent, exportLength, MAX_REPEATS, renderExport, type RenderedFile } from './exportWav';
import { verdicts, type Meter } from './loudness';

interface Props {
  engine: Engine;
  code: string;
  /** Audio has started (the person boarded). Kits and instruments only load after that, and an export before it would use the plain synths. */
  ready: boolean;
}

const TARGETS = [
  { id: 'off', label: 'Leave the level alone', lufs: null },
  { id: 'stream', label: 'Streaming (-14 LUFS)', lufs: -14 },
  { id: 'loud', label: 'Loud (-9 LUFS)', lufs: -9 },
] as const;

const TARGET_HINT: Record<string, string> = {
  off: 'Export exactly what you hear',
  stream: 'Spotify, Apple Music and YouTube level',
  loud: 'Louder and denser. Needs headroom',
};
const kb = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fmtDb = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '-∞');

/** Export: render the song offline and download it as WAV, as one mix or as stems, with a loudness and clipping check. */
export function ExportPanel({ engine, code, ready }: Props) {
  const [mode, setMode] = useState<'mix' | 'stems'>('mix');
  const [repeats, setRepeats] = useState(2);
  const [bits, setBits] = useState<16 | 24>(16);
  const [target, setTarget] = useState<(typeof TARGETS)[number]['id']>('stream');
  const [takes, setTakes] = useState(true);
  const [busy, setBusy] = useState<{ pct: number; label: string } | null>(null);
  const [files, setFiles] = useState<(RenderedFile & { url: string })[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const urls = useRef<string[]>([]);

  const revoke = () => {
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current = [];
  };
  useEffect(() => revoke, []);

  const snap = engine.snapshot();
  const content = channelsWithContent(snap);
  const nothing = content.length === 0 && snap.takes.length === 0;
  const kitsLoading = snap.pattern.kits.some((k) => k && kitStatus(k) === 'loading');
  const secs = exportLength(snap, repeats);

  const run = async () => {
    setErr(null);
    revoke();
    setFiles([]);
    setBusy({ pct: 0, label: 'Starting' });
    try {
      const s = engine.snapshot();
      const out = await renderExport({ ...s, takes: takes ? s.takes : [] }, `starship-${code}-${s.bpm}bpm`, {
        repeats,
        mode,
        bits,
        targetLufs: TARGETS.find((t) => t.id === target)?.lufs ?? null,
        onProgress: (pct, label) => setBusy({ pct, label }),
      });
      const withUrls = out.map((f) => {
        const url = URL.createObjectURL(f.blob);
        urls.current.push(url);
        return { ...f, url };
      });
      setFiles(withUrls);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'The render failed.');
    } finally {
      setBusy(null);
    }
  };

  const downloadAll = async () => {
    for (const f of files) {
      const a = document.createElement('a');
      a.href = f.url;
      a.download = f.name;
      a.click();
      await new Promise((r) => setTimeout(r, 350)); // browsers drop downloads fired in the same instant
    }
  };

  return (
    <section id="sp-export" className="sp-panel sp-export" aria-label="Export">
      <header className="sp-panel-h">
        <span className="sp-idx" aria-hidden="true">07</span>
        <h2>Export</h2>
        <GuideLink topic="export" />
        <span className="sp-sub">Rendered on your device, faster than real time. Nothing is uploaded unless you share it.</span>
      </header>

      <div className="sp-xgrid">
        <fieldset className="sp-xset">
          <legend>Files</legend>
          <div className="sp-seg" role="group" aria-label="Export type">
            <button type="button" className={mode === 'mix' ? 'on' : ''} aria-pressed={mode === 'mix'} onClick={() => setMode('mix')}>Full mix</button>
            <button type="button" className={mode === 'stems' ? 'on' : ''} aria-pressed={mode === 'stems'} onClick={() => setMode('stems')}>Stems</button>
          </div>
          <p className="sp-sub">{mode === 'mix' ? 'One stereo file, through the master chain.' : 'One file per channel, for mixing elsewhere. Stems skip the master compressor so they keep their headroom.'}</p>
        </fieldset>

        <fieldset className="sp-xset">
          <legend>Length</legend>
          <label className="sp-field">
            Play the loop
            <Menu label="Repeats" value={repeats} onChange={setRepeats} options={Array.from({ length: Math.min(4, MAX_REPEATS) }, (_, i) => ({ value: i + 1, label: `${i + 1}× · ${Math.round(snap.music.bars * (i + 1))} bars` }))} />
          </label>
          <p className="sp-sub">About {Math.round(secs)} s including the reverb tail.</p>
        </fieldset>

        <fieldset className="sp-xset">
          <legend>Level</legend>
          <label className="sp-field">
            Loudness
            <Menu label="Loudness target" value={target} disabled={mode === 'stems'} onChange={setTarget} options={TARGETS.map((t) => ({ value: t.id, label: t.label, hint: TARGET_HINT[t.id] }))} />
          </label>
          <label className="sp-field">
            Depth
            <Menu
              label="Bit depth"
              value={bits}
              onChange={setBits}
              options={[
                { value: 16 as 16 | 24, label: '16-bit', hint: 'Standard. Smaller files' },
                { value: 24 as 16 | 24, label: '24-bit', hint: 'More headroom for mixing elsewhere' },
              ]}
            />
          </label>
        </fieldset>
      </div>

      {snap.takes.length > 0 && (
        <label className="sp-check">
          <input type="checkbox" checked={takes} onChange={(e) => setTakes(e.target.checked)} />
          Include takes ({snap.takes.length}). They are everyone's recordings, so only share the file if everyone agreed.
        </label>
      )}

      <div className="sp-rec-row">
        <button type="button" className="sp-btn sp-launch" disabled={!ready || nothing || busy !== null || kitsLoading} onClick={() => void run()}>
          {busy ? `${busy.label}…` : mode === 'mix' ? 'Render the mix' : `Render ${content.length + (takes && snap.takes.length ? 1 : 0)} stems`}
        </button>
        {!ready && <span className="sp-sub">Board the deck first so the sounds can load.</span>}
        {ready && nothing && <span className="sp-sub">Nothing to export yet. Add beats, notes or a take.</span>}
        {ready && kitsLoading && <span className="sp-sub">Drum kits are still loading…</span>}
      </div>

      {busy && (
        <div className="sp-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(busy.pct * 100)} aria-label="Render progress">
          <i style={{ width: `${Math.max(4, busy.pct * 100)}%` }} />
        </div>
      )}
      {err && <p className="sp-err" role="alert">{err}</p>}

      {files.length > 0 && (
        <div className="sp-xresults" role="status" aria-live="polite">
          {files.length > 1 && (
            <button type="button" className="sp-btn small" onClick={() => void downloadAll()}>Download all {files.length}</button>
          )}
          <ul className="sp-xlist">
            {files.map((f) => (
              <li key={f.name}>
                <div className="sp-xfile">
                  <a className="sp-xname" href={f.url} download={f.name}>{f.name}</a>
                  <span className="sp-sub">{kb(f.blob.size)}</span>
                </div>
                <MeterRow m={f.meter} />
                {mode === 'mix' && files.length === 1 && <ShareSong key={f.url} file={f} />}
                {f.appliedDb !== 0 && (
                  <p className="sp-sub">
                    Level {f.appliedDb > 0 ? 'raised' : 'lowered'} {Math.abs(f.appliedDb).toFixed(1)} dB{!f.reachedTarget ? '. The target needs more headroom than the peaks allow: add a limiter or turn the loudest channel down.' : '.'}
                  </p>
                )}
                <ul className="sp-verdicts">
                  {verdicts(f.meter).map((v, i) => (
                    <li key={i} className={v.level}>{v.text}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function MeterRow({ m }: { m: Meter }) {
  const pk = Math.min(1, Math.max(0, (m.peakDb + 24) / 24)); // -24..0 dBFS across the bar
  return (
    <div className="sp-xmeter" aria-label={`Peak ${fmtDb(m.peakDb)} dBFS, loudness ${fmtDb(m.lufs)} LUFS`}>
      <span className="sp-xbar" aria-hidden="true"><i className={m.clipped ? 'hot' : m.peakDb > -1 ? 'warm' : ''} style={{ width: `${pk * 100}%` }} /></span>
      <span className="sp-xnum">peak <b>{fmtDb(m.peakDb)}</b> dBFS</span>
      <span className="sp-xnum">loudness <b>{fmtDb(m.lufs)}</b> LUFS</span>
      {m.clipped > 0 && <span className="sp-xnum clip">clipped <b>{m.clipped.toLocaleString()}</b></span>}
    </div>
  );
}
