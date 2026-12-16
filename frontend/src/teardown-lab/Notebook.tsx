import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { BenchApi } from './useBench';
import type { Hypothesis, HypStatus, MissionState } from './store';
import { hexa } from './vm/isa';

const NEXT: Record<HypStatus, HypStatus> = { open: 'confirmed', confirmed: 'refuted', refuted: 'open' };
const MARK: Record<HypStatus, string> = { open: '?', confirmed: '✓', refuted: '✗' };

interface Props {
  state: MissionState;
  b: BenchApi;
  onChange: (p: Partial<MissionState>) => void;
  onBench: () => void;
}

/** Your notes: what you think the program does, and what you have shown so far. */
export function Notebook({ state, b, onChange, onBench }: Props) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const t = draft.trim();
    if (!t) return;
    const h: Hypothesis = { id: `h${Date.now().toString(36)}${state.hyps.length}`, text: t.slice(0, 200), status: 'open' };
    onChange({ hyps: [...state.hyps, h] });
    setDraft('');
  };
  const notes = Object.entries(state.notes).map(([a, t]) => [Number(a), t] as const).sort((x, y) => x[0] - y[0]);

  return (
    <div className="td-grid2">
      <section className="td-card" aria-label="Hypotheses">
        <div className="td-kicker">HYPOTHESES</div>
        <p className="td-note">Write what you think is true, then try to break it. Click the mark to cycle open, confirmed, refuted.</p>
        <form className="td-addrow" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input className="td-input" value={draft} maxLength={200} placeholder='e.g. "each byte is XOR-ed, then compared"' aria-label="New hypothesis" onChange={(e) => setDraft(e.target.value)} />
          <button className="td-btn sm" type="submit" disabled={!draft.trim()}><Plus size={13} /> Add</button>
        </form>
        {state.hyps.length === 0 ? <p className="td-dim td-p">No hypotheses yet.</p> : (
          <ul className="td-hyps">
            {state.hyps.map((h) => (
              <li key={h.id} className={h.status}>
                <button className="td-mark" aria-label={`Status ${h.status}. Click to change.`} title={h.status} onClick={() => onChange({ hyps: state.hyps.map((x) => (x.id === h.id ? { ...x, status: NEXT[x.status] } : x)) })}>{MARK[h.status]}</button>
                <span>{h.text}</span>
                <button className="td-icon" aria-label="Delete hypothesis" onClick={() => onChange({ hyps: state.hyps.filter((x) => x.id !== h.id) })}><Trash2 size={13} /></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="td-card" aria-label="Annotations">
        <div className="td-kicker">ANNOTATIONS</div>
        <p className="td-note">Notes you pin to addresses in the disassembly appear here too.</p>
        {notes.length === 0 ? <p className="td-dim td-p">None yet. In the disassembler, click the pencil at the end of any line.</p> : (
          <ul className="td-annots">
            {notes.map(([a, t]) => (
              <li key={a}><button className="td-addr" onClick={() => { b.goto(a); onBench(); }}>{hexa(a)}</button><span>{t}</span></li>
            ))}
          </ul>
        )}
      </section>

      <section className="td-card wide" aria-label="Scratch pad">
        <div className="td-kicker">SCRATCH PAD</div>
        <textarea className="td-scratch" value={state.scratch} rows={8} maxLength={4000} spellCheck={false} aria-label="Scratch pad" placeholder="Tables, arithmetic, half-ideas. Saved in this browser." onChange={(e) => onChange({ scratch: e.target.value })} />
      </section>
    </div>
  );
}
