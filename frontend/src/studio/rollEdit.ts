/* Piano-roll editing logic: selection, copy/paste, quantize, transpose, humanize and your own undo/redo.
 * Pure functions, no DOM and no audio, so they run (and are tested) anywhere.
 *
 * The server stays the authority. Every plan here is a list of the same messages the roll already sends
 * (note_add, note_move, note_resize, note_vel, note_del). Before a message is planned it is checked against
 * the same rules the server enforces (range, loop length, key lock, no same-pitch overlap, per-track cap),
 * using a simulated copy of the pattern that each planned message updates. So the plan matches what the
 * server will accept, and anything that would be refused is skipped rather than sent. */

import {
  inScale,
  lockPitch,
  MAX_BATCH,
  MAX_NOTES,
  MAX_NOTES_PER_TRACK,
  PITCH_MAX,
  PITCH_MIN,
  STEPS_PER_BAR,
  type Key,
  type Note,
} from './theory';

export interface Msg {
  type: string;
  payload: unknown;
}

/** A note without identity: what undo remembers, because ids belong to the server and change on re-add. */
export interface Draft {
  p: number;
  s: number;
  l: number;
  v: number;
}

export const SNAPS = [
  { id: '1/4', steps: 4, label: '1/4' },
  { id: '1/8', steps: 2, label: '1/8' },
  { id: '1/16', steps: 1, label: '1/16' },
] as const;
export type SnapId = (typeof SNAPS)[number]['id'];
export const snapSteps = (id: SnapId) => SNAPS.find((s) => s.id === id)?.steps ?? 1;

const MAX_DEL = 64; // the server's studioMaxNoteDel
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const draftOf = (n: Note | Draft): Draft => ({ p: n.p, s: n.s, l: n.l, v: n.v });
const sameDraft = (a: Draft, b: Draft) => a.p === b.p && a.s === b.s && a.l === b.l && a.v === b.v;

/* ---- the rules the server enforces, on a simulated pattern ------------------------------------------ */

interface Sim {
  notes: Note[];
  loop: number;
  key: Key;
  me: string;
  nextId: number;
}

const newSim = (notes: Note[], loop: number, key: Key, me: string): Sim => ({
  notes: notes.map((n) => ({ ...n })),
  loop,
  key,
  me,
  nextId: notes.reduce((m, n) => Math.max(m, n.id), 0) + 1_000_000, // simulated ids never collide with real ones
});

const overlaps = (a: { t: number; p: number; s: number; l: number }, b: { t: number; p: number; s: number; l: number }) =>
  a.t === b.t && a.p === b.p && a.s < b.s + b.l && b.s < a.s + a.l;

const fits = (sim: Sim, t: number, p: number, s: number, l: number) =>
  t >= 0 && t < 3 && p >= PITCH_MIN && p <= PITCH_MAX && s >= 0 && l >= 1 && s + l <= sim.loop;

const collides = (sim: Sim, n: { t: number; p: number; s: number; l: number }, skipId = -1) =>
  sim.notes.some((o) => o.id !== skipId && overlaps(n, o));

const simFind = (sim: Sim, t: number, d: Draft, mineOnly: boolean) =>
  sim.notes.find((n) => n.t === t && n.p === d.p && n.s === d.s && n.l === d.l && (!mineOnly || n.by === sim.me));

/** Try to add notes (all or nothing per batch, like the server). Returns the messages, or null if refused. */
function planAdd(sim: Sim, t: number, drafts: Draft[]): Msg[] {
  const out: Msg[] = [];
  let batch: Draft[] = [];
  const flush = () => {
    if (batch.length) out.push({ type: 'note_add', payload: { t, notes: batch } });
    batch = [];
  };
  for (const d of drafts) {
    const p = d.p;
    const trackCount = sim.notes.filter((n) => n.t === t).length;
    if (!fits(sim, t, p, d.s, d.l) || d.v < 1 || d.v > 127) continue;
    if (sim.key.lock && !inScale(sim.key.root, sim.key.scale, p)) continue;
    if (collides(sim, { t, p, s: d.s, l: d.l })) continue;
    if (sim.notes.length >= MAX_NOTES || trackCount >= MAX_NOTES_PER_TRACK) continue;
    sim.notes.push({ id: sim.nextId++, t, p, s: d.s, l: d.l, v: d.v, by: sim.me });
    batch.push({ p, s: d.s, l: d.l, v: d.v });
    if (batch.length === MAX_BATCH) flush();
  }
  flush();
  return out;
}

function planDelete(sim: Sim, ids: number[]): Msg[] {
  const out: Msg[] = [];
  const gone = new Set(ids);
  sim.notes = sim.notes.filter((n) => !gone.has(n.id));
  for (let i = 0; i < ids.length; i += MAX_DEL) out.push({ type: 'note_del', payload: { ids: ids.slice(i, i + MAX_DEL) } });
  return out;
}

/** Change one note from one state to another. Skipped if the target would be refused. */
function planEdit(sim: Sim, id: number, to: Draft): Msg[] {
  const n = sim.notes.find((x) => x.id === id);
  if (!n) return [];
  const out: Msg[] = [];
  if (to.p !== n.p || to.s !== n.s) {
    if (!fits(sim, n.t, to.p, to.s, n.l)) return [];
    if (to.p !== n.p && sim.key.lock && !inScale(sim.key.root, sim.key.scale, to.p)) return [];
    if (collides(sim, { t: n.t, p: to.p, s: to.s, l: n.l }, n.id)) return [];
    out.push({ type: 'note_move', payload: { id, p: to.p, s: to.s } });
    n.p = to.p;
    n.s = to.s;
  }
  if (to.l !== n.l) {
    if (fits(sim, n.t, n.p, n.s, to.l) && !collides(sim, { t: n.t, p: n.p, s: n.s, l: to.l }, n.id)) {
      out.push({ type: 'note_resize', payload: { id, l: to.l } });
      n.l = to.l;
    }
  }
  if (to.v !== n.v && to.v >= 1 && to.v <= 127) {
    out.push({ type: 'note_vel', payload: { id, v: to.v } });
    n.v = to.v;
  }
  return out;
}

/* ---- undo and redo: operations described by CONTENT, so they survive the server re-numbering notes ------- */

export type Op =
  | { k: 'add'; t: number; notes: Draft[] }
  /** `own`: only remove notes that are yours (what undoing an add does). A plain delete may remove anyone's, as the server allows. */
  | { k: 'del'; t: number; notes: Draft[]; own?: boolean }
  | { k: 'edit'; t: number; edits: { from: Draft; to: Draft }[] }
  | { k: 'group'; ops: Op[] };

export function invert(op: Op): Op {
  switch (op.k) {
    case 'add':
      return { k: 'del', t: op.t, notes: op.notes, own: true };
    case 'del':
      return { k: 'add', t: op.t, notes: op.notes };
    case 'edit':
      return { k: 'edit', t: op.t, edits: op.edits.map((e) => ({ from: e.to, to: e.from })) };
    case 'group':
      return { k: 'group', ops: [...op.ops].reverse().map(invert) };
  }
}

export interface Plan {
  msgs: Msg[];
  /** How many notes the plan could not touch (changed by someone else, or the server would refuse). */
  skipped: number;
}

function planInto(sim: Sim, op: Op, plan: Plan): void {
  switch (op.k) {
    case 'add': {
      const before = sim.notes.length;
      const msgs = planAdd(sim, op.t, op.notes);
      plan.msgs.push(...msgs);
      plan.skipped += op.notes.length - (sim.notes.length - before);
      break;
    }
    case 'del': {
      // Only your own notes: undoing your add must never erase what someone else made or changed since.
      const ids: number[] = [];
      for (const d of op.notes) {
        const n = simFind(sim, op.t, d, Boolean(op.own));
        if (n && !ids.includes(n.id)) ids.push(n.id);
        else plan.skipped++;
      }
      if (ids.length) plan.msgs.push(...planDelete(sim, ids));
      break;
    }
    case 'edit': {
      for (const e of op.edits) {
        // The note must still look exactly like the state we are leaving. If someone else touched it, leave it alone.
        const n = sim.notes.find((x) => x.t === op.t && x.p === e.from.p && x.s === e.from.s && x.l === e.from.l && x.v === e.from.v);
        const msgs = n ? planEdit(sim, n.id, e.to) : [];
        if (!msgs.length && !(n && sameDraft(e.from, e.to))) plan.skipped++;
        plan.msgs.push(...msgs);
      }
      break;
    }
    case 'group':
      for (const o of op.ops) planInto(sim, o, plan);
  }
}

/** Turn an operation into the messages to send, given the pattern as it is right now. */
export function planOp(op: Op, notes: Note[], me: string, key: Key, loopSteps: number): Plan {
  const sim = newSim(notes, loopSteps, key, me);
  const plan: Plan = { msgs: [], skipped: 0 };
  planInto(sim, op, plan);
  return plan;
}

export class History {
  private undoStack: Op[] = [];
  private redoStack: Op[] = [];
  private readonly limit: number;
  constructor(limit = 100) {
    this.limit = limit;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  push(op: Op) {
    this.undoStack.push(op);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }
  /** The operation to run to undo the last one (and move it to the redo stack), or null. */
  undo(): Op | null {
    const op = this.undoStack.pop();
    if (!op) return null;
    this.redoStack.push(op);
    return invert(op);
  }
  redo(): Op | null {
    const op = this.redoStack.pop();
    if (!op) return null;
    this.undoStack.push(op);
    return op;
  }
  clear() {
    this.undoStack = [];
    this.redoStack = [];
  }
}

/** Order a group move so that no note lands on one that has not moved yet: leading edge first. */
export function orderMoves<T extends { from: Draft }>(edits: T[], ds: number, dp: number): T[] {
  return [...edits].sort((a, b) => (dp > 0 ? b.from.p - a.from.p : dp < 0 ? a.from.p - b.from.p : 0) || (ds > 0 ? b.from.s - a.from.s : ds < 0 ? a.from.s - b.from.s : 0));
}

/* ---- selection ------------------------------------------------------------------------------------- */

export interface Rect {
  s0: number; // steps, inclusive
  s1: number;
  p0: number; // pitches, inclusive
  p1: number;
}

/** Notes of one track that touch the rectangle. */
export function boxSelect(notes: Note[], t: number, r: Rect): number[] {
  const s0 = Math.min(r.s0, r.s1);
  const s1 = Math.max(r.s0, r.s1);
  const p0 = Math.min(r.p0, r.p1);
  const p1 = Math.max(r.p0, r.p1);
  return notes.filter((n) => n.t === t && n.p >= p0 && n.p <= p1 && n.s <= s1 && n.s + n.l - 1 >= s0).map((n) => n.id);
}

/** Every note of the track that belongs to the key. (With the lock on that is all of them; with it off it finds the in-key ones.) */
export const selectInKey = (notes: Note[], t: number, key: Key): number[] => notes.filter((n) => n.t === t && inScale(key.root, key.scale, n.p)).map((n) => n.id);

export const selectAll = (notes: Note[], t: number): number[] => notes.filter((n) => n.t === t).map((n) => n.id);

/* ---- copy, paste, duplicate -------------------------------------------------------------------------- */

export interface Clip {
  /** Relative to the earliest copied note. */
  notes: Draft[];
  span: number;
}

export function copyNotes(notes: Note[], ids: Iterable<number>): Clip | null {
  const want = new Set(ids);
  const picked = notes.filter((n) => want.has(n.id));
  if (!picked.length) return null;
  const s0 = Math.min(...picked.map((n) => n.s));
  const end = Math.max(...picked.map((n) => n.s + n.l));
  return { notes: picked.map((n) => ({ p: n.p, s: n.s - s0, l: n.l, v: n.v })), span: end - s0 };
}

/** The drafts a paste at `atStep` would add: moved there, clipped to the loop, pitches snapped to the key when it is locked. */
export function pasteDrafts(clip: Clip, atStep: number, key: Key, loopSteps: number, transpose = 0): Draft[] {
  const out: Draft[] = [];
  for (const d of clip.notes) {
    const s = atStep + d.s;
    if (s >= loopSteps) continue;
    const p = lockPitch(key, d.p + transpose);
    out.push({ p, s, l: Math.max(1, Math.min(d.l, loopSteps - s)), v: d.v });
  }
  return out;
}

/** Copy everything that starts in [s0, s1) on a track `shift` steps to the right. */
export function duplicateRange(notes: Note[], t: number, s0: number, s1: number, shift: number, key: Key, loopSteps: number): Draft[] {
  const clip = copyNotes(
    notes,
    notes.filter((n) => n.t === t && n.s >= s0 && n.s < s1).map((n) => n.id),
  );
  if (!clip) return [];
  const first = Math.min(...notes.filter((n) => n.t === t && n.s >= s0 && n.s < s1).map((n) => n.s));
  return pasteDrafts(clip, first + shift, key, loopSteps);
}

/* ---- quantize, transpose, humanize ---------------------------------------------------------------------- */

/** Snap note starts to a grid. `strength` 0..1: 1 lands exactly on the grid, less moves them part of the way. */
export function quantizeEdits(notes: Note[], ids: Set<number>, grid: number, strength: number, loopSteps: number): { from: Draft; to: Draft }[] {
  const out: { from: Draft; to: Draft }[] = [];
  for (const n of notes) {
    if (!ids.has(n.id)) continue;
    const target = Math.round(n.s / grid) * grid;
    const s = clamp(n.s + Math.round((target - n.s) * clamp(strength, 0, 1)), 0, loopSteps - n.l);
    if (s !== n.s) out.push({ from: draftOf(n), to: { ...draftOf(n), s } });
  }
  return out;
}

export type TransposeMode = 'scale' | 'semi' | 'octave';

/** Move one pitch by `steps` scale degrees (stays in the key), or by semitones / octaves. */
export function shiftPitch(p: number, steps: number, mode: TransposeMode, key: Key): number {
  if (mode === 'octave') return p + 12 * steps;
  if (mode === 'semi' || !key.lock) return p + steps;
  let q = p;
  const dir = steps < 0 ? -1 : 1;
  for (let i = 0; i < Math.abs(steps); i++) {
    q += dir;
    while (q >= PITCH_MIN && q <= PITCH_MAX && !inScale(key.root, key.scale, q)) q += dir;
  }
  return q;
}

/**
 * Transpose a selection. All or nothing: if any note would leave the range, nothing moves, so a chord never
 * loses its top note. With the lock on, semitone steps would land out of key, so use scale degrees there.
 */
export function transposeEdits(notes: Note[], ids: Set<number>, steps: number, mode: TransposeMode, key: Key): { from: Draft; to: Draft }[] | null {
  const picked = notes.filter((n) => ids.has(n.id));
  const edits: { from: Draft; to: Draft }[] = [];
  for (const n of picked) {
    const p = shiftPitch(n.p, steps, mode, key);
    if (p < PITCH_MIN || p > PITCH_MAX) return null;
    if (key.lock && !inScale(key.root, key.scale, p)) return null;
    edits.push({ from: draftOf(n), to: { ...draftOf(n), p } });
  }
  // Moving up: highest first, so a note never lands on one that has not moved yet.
  edits.sort((a, b) => (steps >= 0 ? b.from.p - a.from.p : a.from.p - b.from.p));
  return edits;
}

/** A small deterministic random generator, so humanize can be tested and replayed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Humanize velocity: every note moves by a random amount up to `amount` percent of the range (0..100).
 * Timing is not touched here. The room's grid is in sixteenths, and moving a note by a whole step is a
 * different rhythm, not a human feel; real timing humanize needs a finer grid on the server.
 */
export function humanizeEdits(notes: Note[], ids: Set<number>, amount: number, seed: number): { from: Draft; to: Draft }[] {
  const rand = rng(seed);
  const spread = (clamp(amount, 0, 100) / 100) * 40; // up to +-40 velocity at full strength
  const out: { from: Draft; to: Draft }[] = [];
  for (const n of notes) {
    if (!ids.has(n.id)) continue;
    const v = clamp(Math.round(n.v + (rand() * 2 - 1) * spread), 1, 127);
    if (v !== n.v) out.push({ from: draftOf(n), to: { ...draftOf(n), v } });
  }
  return out;
}

export const barOf = (step: number) => Math.floor(step / STEPS_PER_BAR);

/* ---- sending without tripping the server's rate limits --------------------------------------------------- */

/** The server allows about 25 edits a second and 10 note adds a second. A 60-note transpose sent at once would be cut off, so bulk edits are paced. */
export function createPacedSender(send: (type: string, payload?: unknown) => void, schedule: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms)) {
  const queue: Msg[] = [];
  let running = false;
  const gap = (m: Msg) => (m.type === 'note_add' ? 115 : 45);
  const pump = () => {
    const m = queue.shift();
    if (!m) {
      running = false;
      return;
    }
    send(m.type, m.payload);
    schedule(pump, gap(m));
  };
  return {
    push(msgs: Msg[]) {
      queue.push(...msgs);
      if (!running && queue.length) {
        running = true;
        pump();
      }
    },
    get pending() {
      return queue.length;
    },
    clear() {
      queue.length = 0;
    },
  };
}
