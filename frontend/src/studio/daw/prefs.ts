/* What the Rig remembers on this device: your synth knobs, octave, repeat, cue level, last tab, and which sounds
 * you swapped onto which drum track in each room. Everything read back is validated, because storage is just text
 * that anything with access to this browser profile could have edited. Pure apart from the two load/save pairs. */

import { SWAPPABLE_TRACKS } from './hotswap';
import { REPEAT_DIVS } from './jamKeys';
import { DEFAULT_MACROS, type Macros } from './synthMap';

export type RigTab = 'sounds' | 'jam' | 'rack' | 'signal' | 'logger';
export const RIG_TABS: RigTab[] = ['sounds', 'jam', 'rack', 'signal', 'logger'];

export interface RigPrefs {
  tab: RigTab;
  macros: Macros;
  octave: number;
  velocity: number;
  repeat: boolean;
  div: string;
  cueVol: number;
  autoKey: boolean;
  target: number;
}

export const DEFAULT_PREFS: RigPrefs = { tab: 'sounds', macros: DEFAULT_MACROS, octave: 4, velocity: 100, repeat: false, div: '1/16', cueVol: 0.8, autoKey: true, target: 0 };

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

export function sanitizePrefs(raw: unknown): RigPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const d = DEFAULT_PREFS;
  const m = (r.macros && typeof r.macros === 'object' ? r.macros : {}) as Record<string, unknown>;
  return {
    tab: RIG_TABS.includes(r.tab) ? r.tab : d.tab,
    macros: {
      shape: num(m.shape, 0, 100, d.macros.shape),
      cutoff: num(m.cutoff, 0, 100, d.macros.cutoff),
      resonance: num(m.resonance, 0, 100, d.macros.resonance),
      env: num(m.env, 0, 100, d.macros.env),
      drive: num(m.drive, 0, 100, d.macros.drive),
      space: num(m.space, 0, 100, d.macros.space),
    },
    octave: Math.round(num(r.octave, 1, 7, d.octave)),
    velocity: Math.round(num(r.velocity, 10, 127, d.velocity)),
    repeat: typeof r.repeat === 'boolean' ? r.repeat : d.repeat,
    div: REPEAT_DIVS.some((x) => x.id === r.div) ? r.div : d.div,
    cueVol: num(r.cueVol, 0, 1, d.cueVol),
    autoKey: typeof r.autoKey === 'boolean' ? r.autoKey : d.autoKey,
    target: SWAPPABLE_TRACKS.includes(r.target) ? r.target : d.target,
  };
}

/** Keep only swappable tracks whose sound still exists. A deleted import quietly drops out. */
export function sanitizeHeld(raw: unknown, exists: (id: string) => boolean): Record<number, string> {
  const out: Record<number, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = Number(k);
    if (SWAPPABLE_TRACKS.includes(t) && typeof v === 'string' && v.length <= 80 && exists(v)) out[t] = v;
  }
  return out;
}

const roomKey = (code: string) => String(code).slice(0, 40);

/** Rooms remembered, most recent first. Older ones fall off so storage cannot grow without limit. */
export const MAX_ROOMS = 24;
export function touchRoom(rooms: Record<string, { held: Record<string, string>; at: number }>, code: string, held: Record<number, string>, now: number) {
  const next = { ...rooms };
  if (Object.keys(held).length) next[roomKey(code)] = { held: Object.fromEntries(Object.entries(held)), at: now };
  else delete next[roomKey(code)];
  const keep = Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_ROOMS);
  return Object.fromEntries(keep);
}

const PREFS_KEY = 'iw.studio.rig.prefs.v1';
const ROOMS_KEY = 'iw.studio.rig.rooms.v1';

export function loadPrefs(): RigPrefs {
  try {
    return sanitizePrefs(JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null'));
  } catch {
    return sanitizePrefs(null);
  }
}
export function savePrefs(p: RigPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* blocked or full: the Rig just forgets next visit */
  }
}

const readRooms = (): Record<string, { held: Record<string, string>; at: number }> => {
  try {
    const raw = JSON.parse(localStorage.getItem(ROOMS_KEY) ?? '{}');
    const out: Record<string, { held: Record<string, string>; at: number }> = {};
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw as Record<string, any>)) {
        if (v && typeof v === 'object' && v.held && typeof v.held === 'object' && typeof v.at === 'number') out[roomKey(k)] = { held: v.held, at: v.at };
      }
    }
    return out;
  } catch {
    return {};
  }
};
export const loadHeldRaw = (code: string): unknown => readRooms()[roomKey(code)]?.held;
export function saveHeld(code: string, held: Record<number, string>) {
  try {
    localStorage.setItem(ROOMS_KEY, JSON.stringify(touchRoom(readRooms(), code, held, Date.now())));
  } catch {
    /* ignore */
  }
}
