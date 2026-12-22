import { useRef, useState, type DragEvent } from 'react';
import { TRACKS } from '../audio';
import { ROLES, type Role } from './features';
import { SWAPPABLE_TRACKS, TRACK_ROLES, type HotSwapState } from './hotswap';
import type { Sound } from './library';
import { emptyQuery, tagCounts, type Query } from './soundQuery';
import { HudSlider, HudSwitch } from './Hud';

export interface Row {
  sound: Sound;
  /** similarity score 0..1 when ranking by similarity */
  score?: number;
}

interface Props {
  rows: Row[];
  total: number;
  ready: boolean;
  boarded: boolean;
  query: Query;
  setQuery: (q: Query) => void;
  similarTo: Sound | null;
  setSimilarTo: (s: Sound | null) => void;
  selectedId: string | null;
  onSelect: (s: Sound) => void;
  hs: HotSwapState;
  target: number;
  setTarget: (t: number) => void;
  onToggleHs: () => void;
  onStep: (d: 1 | -1) => void;
  onCommit: () => void;
  onRevert: () => void;
  onLoad: (s: Sound) => void;
  onClearTrack: (t: number) => void;
  onToggleFav: (id: string) => void;
  onImport: (files: File[]) => Promise<string>;
  onRemove: (s: Sound) => void;
  onClearImports: () => void;
  storage: { available: boolean; count: number; bytes: number; seconds: number; maxBytes: number; maxSeconds: number; maxCount: number };
  onRoll: () => void;
  canEdit: boolean;
  rollNote: string | null;
  rollPattern: boolean;
  setRollPattern: (v: boolean) => void;
  cueVol: number;
  setCueVol: (v: number) => void;
  autoKey: boolean;
  setAutoKey: (v: boolean) => void;
  keyLabel: string;
}

const trackLabel = (t: number) => TRACKS[t]?.label ?? `Track ${t + 1}`;

function Wave({ peaks }: { peaks: Float32Array }) {
  const w = peaks.length;
  const d = Array.from(peaks, (p, i) => `M${i} ${10 - p * 9}V${10 + p * 9}`).join('');
  return (
    <svg className="dw-wave" viewBox={`0 0 ${w} 20`} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function SoundBrowser(p: Props) {
  const [drag, setDrag] = useState(false);
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const tags = tagCounts(p.rows.map((r) => r.sound)).slice(0, 10);
  const hsRoles = p.hs.active && p.hs.target != null ? TRACK_ROLES[p.hs.target] : null;
  const cur = p.hs.active ? p.hs.candidates[p.hs.index] : p.selectedId;

  const toggleRole = (r: Role) => p.setQuery({ ...p.query, roles: p.query.roles.includes(r) ? p.query.roles.filter((x) => x !== r) : [...p.query.roles, r] });
  const toggleTag = (t: string) => p.setQuery({ ...p.query, tags: p.query.tags.includes(t) ? p.query.tags.filter((x) => x !== t) : [...p.query.tags, t] });
  const run = async (files: File[]) => files.length && setMsg(await p.onImport(files));
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void run([...e.dataTransfer.files]);
  };
  const move = (dir: 1 | -1) => {
    if (!p.rows.length) return;
    const i = p.rows.findIndex((r) => r.sound.id === p.selectedId);
    p.onSelect(p.rows[(i < 0 ? (dir === 1 ? 0 : p.rows.length - 1) : (i + dir + p.rows.length) % p.rows.length)]!.sound);
  };

  return (
    <div className="dw-browser" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
      <div className="dw-hs-targets" role="group" aria-label="Drum track to hot-swap">
        <span className="dw-label">Target</span>
        {SWAPPABLE_TRACKS.map((t) => (
          <button key={t} type="button" className={`${p.target === t ? 'on' : ''}${p.hs.held[t] ? ' held' : ''}`} aria-pressed={p.target === t} onClick={() => p.setTarget(t)} title={p.hs.held[t] ? 'Holds a swapped sound' : 'Using the room kit sound'}>
            {trackLabel(t)}
          </button>
        ))}
        <HudSwitch on={p.hs.active} onChange={p.onToggleHs} label="Hot-swap mode (Q)">{p.hs.active ? 'HOT-SWAP ● Q' : 'HOT-SWAP · Q'}</HudSwitch>
        <button type="button" className="dw-ghost" disabled={!p.hs.held[p.target]} onClick={() => p.onClearTrack(p.target)}>Back to room kit</button>
      </div>

      {p.hs.active && p.hs.target != null && (
        <div className="dw-hs-banner" role="status">
          <b>HOT-SWAP LOCK · {trackLabel(p.hs.target)}</b>
          <span>The loop keeps playing. <kbd>↑</kbd><kbd>↓</kbd> try the next sound, <kbd>Enter</kbd> keeps it, <kbd>Esc</kbd> puts the old one back.</span>
          <span className="dw-hs-btns">
            <button type="button" onClick={() => p.onStep(-1)} aria-label="Previous sound">‹</button>
            <button type="button" onClick={() => p.onStep(1)} aria-label="Next sound">›</button>
            <button type="button" className="keep" onClick={p.onCommit}>Keep</button>
            <button type="button" onClick={p.onRevert}>Revert</button>
          </span>
        </div>
      )}

      <div className="dw-bar">
        <input className="dw-search" type="search" placeholder="Search sounds, e.g. dark kick" value={p.query.text} onChange={(e) => p.setQuery({ ...p.query, text: e.target.value })} aria-label="Search sounds" />
        <button type="button" className={`dw-chip${p.query.favOnly ? ' on' : ''}`} aria-pressed={p.query.favOnly} onClick={() => p.setQuery({ ...p.query, favOnly: !p.query.favOnly })}>★ Favourites</button>
        <button type="button" className="dw-chip" onClick={() => file.current?.click()}>＋ Import audio</button>
        <input ref={file} type="file" accept="audio/*" multiple hidden onChange={(e) => { void run([...(e.target.files ?? [])]); e.target.value = ''; }} />
        {p.canEdit && <label className="dw-check" title="Off by default: Roll kit only changes the sounds YOU hear. Turn this on to also replace the room's drum pattern with a seed beat."><input type="checkbox" checked={p.rollPattern} onChange={(e) => p.setRollPattern(e.target.checked)} /> also replace room beat</label>}
        <button type="button" className="dw-roll" disabled={!p.ready || !p.boarded} onClick={p.onRoll} title="Pick a mood and give every drum track a fresh sound, for you">⟲ Roll kit</button>
      </div>

      <div className="dw-chips" role="group" aria-label="Filter by role">
        {ROLES.map((r) => (
          <button key={r} type="button" className={`dw-chip${p.query.roles.includes(r) ? ' on' : ''}${hsRoles && !hsRoles.includes(r) ? ' dim' : ''}`} aria-pressed={p.query.roles.includes(r)} onClick={() => toggleRole(r)}>{r}</button>
        ))}
      </div>
      <div className="dw-chips" role="group" aria-label="Filter by feel">
        {tags.map(([t, n]) => (
          <button key={t} type="button" className={`dw-chip tag${p.query.tags.includes(t) ? ' on' : ''}`} aria-pressed={p.query.tags.includes(t)} onClick={() => toggleTag(t)}>{t} <small>{n}</small></button>
        ))}
        {(p.query.text || p.query.roles.length || p.query.tags.length || p.query.favOnly) && <button type="button" className="dw-chip clear" onClick={() => p.setQuery(emptyQuery())}>Clear filters</button>}
      </div>

      <div className="dw-opts">
        <HudSlider label="Cue volume" value={p.cueVol} min={0} max={1} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={p.setCueVol} hint="Auditioning plays on its own bus, straight to your speakers, away from the mix and your recording." />
        <label className="dw-check"><input type="checkbox" checked={p.autoKey} onChange={(e) => p.setAutoKey(e.target.checked)} /> Auto-key to {p.keyLabel}</label>
        {p.similarTo && <button type="button" className="dw-chip on" onClick={() => p.setSimilarTo(null)}>Similar to “{p.similarTo.name}” ✕</button>}
      </div>

      {p.rollNote && <p className="dw-note-inline" role="status">{p.rollNote}</p>}
      {msg && <p className="dw-note-inline" role="status">{msg}</p>}
      {!p.ready && <p className="dw-note">Analysing the built-in pack...</p>}

      <ul className="dw-list" role="listbox" aria-label={`Sounds, ${p.rows.length} of ${p.total}`} tabIndex={0} onKeyDown={(e) => {
        if (p.hs.active) return; // the hot-swap keys are handled globally while it is on
        if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      }}>
        {p.rows.map(({ sound: s, score }) => (
          <li key={s.id} role="option" aria-selected={cur === s.id} className={`dw-row${cur === s.id ? ' sel' : ''}${p.hs.held[p.target] === s.id ? ' held' : ''}`} onClick={() => p.onSelect(s)} onDoubleClick={() => p.onLoad(s)}>
            <button type="button" className={`dw-star${s.favorite ? ' on' : ''}`} aria-pressed={s.favorite} aria-label={`Favourite ${s.name}`} onClick={(e) => { e.stopPropagation(); p.onToggleFav(s.id); }}>★</button>
            <Wave peaks={s.peaks} />
            <span className="dw-name">{s.name}{s.source === 'import' && <em> imported</em>}</span>
            <span className="dw-role">{s.role}</span>
            <span className="dw-tags">{s.tags.slice(0, 3).join(' · ')}</span>
            {score != null && <span className="dw-score" title="Similarity" style={{ ['--s' as string]: `${Math.max(0, score) * 100}%` }} />}
            <span className="dw-acts">
              {s.source === 'import' && <button type="button" onClick={(e) => { e.stopPropagation(); p.onRemove(s); }} title="Remove from the library and from this device" aria-label={`Remove ${s.name}`}>✕</button>}
              <button type="button" onClick={(e) => { e.stopPropagation(); p.setSimilarTo(s); }} title="Find similar sounds" aria-label={`Find sounds similar to ${s.name}`}>≈</button>
              <button type="button" onClick={(e) => { e.stopPropagation(); p.onLoad(s); }} title={`Put on ${trackLabel(p.target)}`} aria-label={`Put ${s.name} on ${trackLabel(p.target)}`}>→ {trackLabel(p.target)}</button>
            </span>
          </li>
        ))}
        {p.ready && !p.rows.length && <li className="dw-empty">Nothing matches. Clear a filter, or drop an audio file here.</li>}
      </ul>
      <div className="dw-store">
        {p.storage.available
          ? <span>Saved on this device: <b>{p.storage.count}</b> of {p.storage.maxCount} sounds · {(p.storage.bytes / 1048576).toFixed(1)} of {Math.round(p.storage.maxBytes / 1048576)} MB · {Math.round(p.storage.seconds)} of {p.storage.maxSeconds} s</span>
          : <span>This browser will not save imports, so they last until you close the tab.</span>}
        {p.storage.count > 0 && <button type="button" className="dw-ghost" onClick={() => { if (window.confirm('Remove every imported sound from this device?')) p.onClearImports(); }}>Remove all imports</button>}
      </div>
      {drag && <div className="dw-drop" aria-hidden="true">Drop audio files to import (stays on this device)</div>}
    </div>
  );
}
