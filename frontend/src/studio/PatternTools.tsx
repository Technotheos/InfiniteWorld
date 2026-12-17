import { useEffect, useRef, useState } from 'react';
import { TRACKS } from './audio';
import { Menu } from './Menu';
import { euclidEdits, fillEdits, humanizeEdits, STARTERS, starterEdits, type Edit, type Grid } from './patternGen';
import type { StudioSend } from './studioApi';

/** The server drops step edits faster than 25 a second, so send one every 50 ms. */
const GAP_MS = 50;

export function PatternTools({ grid, send }: { grid: Grid; send: StudioSend }) {
  const [busy, setBusy] = useState(false);
  const [track, setTrack] = useState(3);
  const [hits, setHits] = useState(5);
  const [shift, setShift] = useState(0);
  const [amount, setAmount] = useState(12);
  const timer = useRef(0);
  useEffect(() => () => window.clearInterval(timer.current), []);

  const run = (edits: Edit[]) => {
    if (!edits.length) return;
    setBusy(true);
    let i = 0;
    timer.current = window.setInterval(() => {
      const e = edits[i++];
      if (e) send(e.type, e.payload);
      if (i >= edits.length) {
        window.clearInterval(timer.current);
        setBusy(false);
      }
    }, GAP_MS);
  };

  return (
    <div className="sp-tools sp-gen" role="group" aria-label="Pattern tools">
      <div className="sp-seg" role="group" aria-label="Starter drum patterns (replaces the drum rows for everyone)">
        {STARTERS.map((p) => (
          <button key={p.id} type="button" disabled={busy} title={`Replace the drum rows with ${p.label}`} onClick={() => run(starterEdits(grid, p.id))}>
            {p.label}
          </button>
        ))}
      </div>
      <Menu label="Rhythm track" value={String(track)} disabled={busy} placeholder="Track" onChange={(v) => setTrack(Number(v))} options={TRACKS.map((t, i) => ({ value: String(i), label: t.label }))} />
      <label className="sp-vol">
        Hits {hits}
        <input type="range" min={1} max={16} value={hits} onChange={(e) => setHits(Number(e.target.value))} />
      </label>
      <label className="sp-vol">
        Shift {shift}
        <input type="range" min={0} max={15} value={shift} onChange={(e) => setShift(Number(e.target.value))} />
      </label>
      <button type="button" className="sp-btn ghost small" disabled={busy} onClick={() => run(euclidEdits(grid, track, hits, shift))}>Spread hits</button>
      <button type="button" className="sp-btn ghost small" disabled={busy} onClick={() => run(fillEdits(grid))}>Snare fill</button>
      <label className="sp-vol">
        Humanize ±{amount}
        <input type="range" min={2} max={30} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
      </label>
      <button type="button" className="sp-btn ghost small" disabled={busy} onClick={() => run(humanizeEdits(grid, amount))}>Humanize</button>
      {busy && <span className="sp-sub" role="status">Writing pattern…</span>}
    </div>
  );
}