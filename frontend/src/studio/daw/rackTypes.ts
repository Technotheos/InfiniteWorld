/* The rig's effect settings. They live on YOUR device (like solo), not in the room: they shape what you monitor
 * and what your own export renders, and nobody else's mix changes. Pure data plus validation, so audio.ts can
 * carry it in an export snapshot without importing any audio-node code. */

export type EqType = 'highpass' | 'lowshelf' | 'peaking' | 'highshelf' | 'lowpass';

export interface EqBand {
  type: EqType;
  on: boolean;
  freq: number;
  gain: number;
  q: number;
}

export interface RackSettings {
  /** the whole insert chain on the master bus */
  on: boolean;
  eq: { on: boolean; bands: EqBand[] };
  sat: { on: boolean; drive: number; mix: number };
  comp: { on: boolean; threshold: number; ratio: number; attack: number; release: number; knee: number; makeup: number; mix: number; lookahead: number };
  /** kick-keyed ducking on chosen channels (post-fader kick as the key) */
  duck: { on: boolean; threshold: number; ratio: number; attack: number; release: number; knee: number; targets: number[] };
  limiter: { on: boolean; ceiling: number; release: number; lookahead: number };
}

export const KICK_CHANNEL = 0;
/** Channels the ducker may act on: bass (5), lead (6), perc (7), then chords, melody and 808. */
export const DUCKABLE = [5, 6, 7, 8, 9, 10] as const;

export const DEFAULT_RACK: RackSettings = {
  on: true,
  eq: {
    on: true,
    bands: [
      { type: 'highpass', on: false, freq: 28, gain: 0, q: 0.71 },
      { type: 'lowshelf', on: true, freq: 110, gain: 0, q: 0.71 },
      { type: 'peaking', on: true, freq: 380, gain: 0, q: 1 },
      { type: 'peaking', on: true, freq: 2800, gain: 0, q: 1 },
      { type: 'highshelf', on: true, freq: 9000, gain: 0, q: 0.71 },
      { type: 'lowpass', on: false, freq: 19000, gain: 0, q: 0.71 },
    ],
  },
  sat: { on: false, drive: 30, mix: 100 },
  comp: { on: false, threshold: -16, ratio: 2.5, attack: 18, release: 140, knee: 8, makeup: 0, mix: 100, lookahead: 3 },
  duck: { on: false, threshold: -30, ratio: 6, attack: 2, release: 160, knee: 4, targets: [5, 10] },
  limiter: { on: true, ceiling: -1, release: 90, lookahead: 5 },
};

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const EQ_TYPES: EqType[] = ['highpass', 'lowshelf', 'peaking', 'highshelf', 'lowpass'];

/** Anything read from storage or built by the UI passes through here, so the audio graph only ever sees sane numbers. */
export function sanitizeRack(raw: unknown): RackSettings {
  const d = DEFAULT_RACK;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const eqBands: unknown[] = Array.isArray(r.eq?.bands) ? r.eq.bands : [];
  const bands = d.eq.bands.map((b, i) => {
    const x = (eqBands[i] ?? {}) as Record<string, unknown>;
    return {
      type: b.type, // a band's filter type is fixed by its slot
      on: bool(x.on, b.on),
      freq: num(x.freq, 20, 20000, b.freq),
      gain: num(x.gain, -18, 18, b.gain),
      q: num(x.q, 0.2, 12, b.q),
    } as EqBand;
  });
  void EQ_TYPES;
  const t = Array.isArray(r.duck?.targets) ? (r.duck.targets as unknown[]).filter((c): c is number => typeof c === 'number' && (DUCKABLE as readonly number[]).includes(c)) : d.duck.targets;
  return {
    on: bool(r.on, d.on),
    eq: { on: bool(r.eq?.on, d.eq.on), bands },
    sat: { on: bool(r.sat?.on, d.sat.on), drive: num(r.sat?.drive, 0, 100, d.sat.drive), mix: num(r.sat?.mix, 0, 100, d.sat.mix) },
    comp: {
      on: bool(r.comp?.on, d.comp.on),
      threshold: num(r.comp?.threshold, -60, 0, d.comp.threshold),
      ratio: num(r.comp?.ratio, 1, 20, d.comp.ratio),
      attack: num(r.comp?.attack, 0.1, 200, d.comp.attack),
      release: num(r.comp?.release, 10, 1500, d.comp.release),
      knee: num(r.comp?.knee, 0, 24, d.comp.knee),
      makeup: num(r.comp?.makeup, 0, 18, d.comp.makeup),
      mix: num(r.comp?.mix, 0, 100, d.comp.mix),
      lookahead: num(r.comp?.lookahead, 0, 10, d.comp.lookahead),
    },
    duck: {
      on: bool(r.duck?.on, d.duck.on),
      threshold: num(r.duck?.threshold, -60, 0, d.duck.threshold),
      ratio: num(r.duck?.ratio, 1, 20, d.duck.ratio),
      attack: num(r.duck?.attack, 0.1, 50, d.duck.attack),
      release: num(r.duck?.release, 20, 800, d.duck.release),
      knee: num(r.duck?.knee, 0, 24, d.duck.knee),
      targets: [...new Set(t)],
    },
    limiter: { on: bool(r.limiter?.on, d.limiter.on), ceiling: num(r.limiter?.ceiling, -12, 0, d.limiter.ceiling), release: num(r.limiter?.release, 10, 500, d.limiter.release), lookahead: num(r.limiter?.lookahead, 1, 10, d.limiter.lookahead) },
  };
}

/* ---- the live store ----------------------------------------------------------------------------------- */

const KEY = 'iw.studio.rack.v1';
let current: RackSettings = load();
const subs = new Set<(s: RackSettings) => void>();

function load(): RackSettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    return sanitizeRack(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeRack(null);
  }
}

export const getRack = () => current;
export function setRack(next: RackSettings | ((s: RackSettings) => RackSettings)) {
  current = sanitizeRack(typeof next === 'function' ? next(current) : next);
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* private mode: the settings just last for this visit */
  }
  subs.forEach((f) => f(current));
}
export function onRack(fn: (s: RackSettings) => void): () => void {
  subs.add(fn);
  return () => void subs.delete(fn);
}
