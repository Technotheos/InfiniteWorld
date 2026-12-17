/** Pattern tools: build the edits that turn the current grid into a new one. Uses only messages the server already accepts. */
import { defaultVel, VEL_MAX, VEL_MIN } from './audio';

export type Edit = { type: 'step' | 'vel' | 'kit' | 'swing'; payload: Record<string, unknown> };
export interface Grid {
  cells: string[][];
  vel: number[][];
  kits: string[];
  swing: number;
}

/** Velocity per step, 0 = off. */
type Row = number[];
const STEPS = 16;
const clamp = (v: number) => Math.max(VEL_MIN, Math.min(VEL_MAX, Math.round(v)));
const velAt = (g: Grid, t: number, s: number) => (g.cells[t]?.[s] ? g.vel[t]?.[s] || defaultVel(t, s) : 0);

/** 'X' accent, 'x' normal, 'o' ghost, '.' rest. */
const row = (text: string): Row => [...text].map((c) => (c === 'X' ? 120 : c === 'x' ? 96 : c === 'o' ? 45 : 0));

/** Tracks: 0 kick, 1 snare, 2 clap, 3 hat, 4 open hat, 7 perc. Bass and lead (5, 6) are left alone. */
export const STARTERS = [
  { id: 'boombap', label: 'Boom bap', kit: 'boombap', swing: 58, rows: { 0: 'X......x..X.....', 1: '....X..o....X..o', 2: '................', 3: 'x.x.x.x.x.x.x.x.', 4: '..............x.', 7: '................' } },
  { id: 'lofi', label: 'Lo-fi beat', kit: 'lofi', swing: 62, rows: { 0: 'X.........x.....', 1: '....x.......x...', 2: '................', 3: 'x.o.x.o.x.o.x.o.', 4: '................', 7: '.......o......o.' } },
  { id: 'trap', label: 'Trap', kit: 'trap', swing: 50, rows: { 0: 'X......x..x.....', 1: '........X.......', 2: '........x.......', 3: 'x.x.x.x.x.x.xoxo', 4: '......x.........', 7: '................' } },
  { id: 'house', label: 'House', kit: 'house', swing: 50, rows: { 0: 'X...X...X...X...', 1: '................', 2: '....X.......X...', 3: 'x...x...x...x...', 4: '..x...x...x...x.', 7: '.......o.......o' } },
] as const;

function diffRow(g: Grid, t: number, next: Row): Edit[] {
  const out: Edit[] = [];
  for (let s = 0; s < STEPS; s++) {
    const was = velAt(g, t, s);
    const v = next[s] ?? 0;
    if (was === v) continue;
    if (!v) out.push({ type: 'step', payload: { t, s, on: false } });
    else if (!was) out.push({ type: 'step', payload: { t, s, on: true, v } });
    else out.push({ type: 'vel', payload: { t, s, v } });
  }
  return out;
}

export function starterEdits(g: Grid, id: string): Edit[] {
  const p = STARTERS.find((x) => x.id === id);
  if (!p) return [];
  const out: Edit[] = [];
  if (g.swing !== p.swing) out.push({ type: 'swing', payload: { v: p.swing } });
  for (const [key, text] of Object.entries(p.rows)) {
    const t = Number(key);
    if (g.kits[t] !== p.kit) out.push({ type: 'kit', payload: { t, id: p.kit } });
    out.push(...diffRow(g, t, row(text)));
  }
  return out;
}

/** Spread `hits` as evenly as possible over 16 steps, starting `shift` steps in. */
export function euclidEdits(g: Grid, t: number, hits: number, shift: number): Edit[] {
  const next = Array.from({ length: STEPS }, (_, s) => (((s - shift + STEPS) % STEPS) * hits) % STEPS < hits ? defaultVel(t, s) : 0);
  return diffRow(g, t, next);
}

/** A snare build over the last beat. `rand` is injectable for tests. */
export function fillEdits(g: Grid, rand: () => number = Math.random): Edit[] {
  const next = Array.from({ length: STEPS }, (_, s) => velAt(g, 1, s));
  for (let s = 12; s < STEPS; s++) next[s] = s === 15 || rand() < 0.7 ? clamp(55 + (s - 12) * 22) : 0;
  return diffRow(g, 1, next);
}

/** Nudge every lit pad's velocity by up to ±amount. */
export function humanizeEdits(g: Grid, amount: number, rand: () => number = Math.random): Edit[] {
  return g.cells.flatMap((r, t) =>
    r.flatMap((owner, s): Edit[] => {
      if (!owner) return [];
      const was = velAt(g, t, s);
      const v = clamp(was + (rand() * 2 - 1) * amount);
      return v === was ? [] : [{ type: 'vel', payload: { t, s, v } }];
    }),
  );
}