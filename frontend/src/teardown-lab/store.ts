import type { Env } from './vm/machine';

/** Everything about the Teardown Bay that is kept between visits. Per browser, like the other labs. */
const KEY = 'iw.teardown.v1';
export const BASE_XP = 100;
export const BONUS_XP = 25;
export const HINT_COST = 10;
export const MIN_XP = 50;

export type HypStatus = 'open' | 'confirmed' | 'refuted';
export interface Hypothesis {
  id: string;
  text: string;
  status: HypStatus;
}

export interface MissionState {
  /** Notes pinned to addresses in the disassembly. */
  notes: Record<string, string>;
  hyps: Hypothesis[];
  scratch: string;
  /** The player's own patches to the bench copy: address -> byte. */
  patches: Record<string, number>;
  breakpoints: number[];
  hintsUsed: number;
  wrong: number;
  solved: boolean;
  xp: number;
  env: Env | null;
}

export interface TeardownState {
  binary: Record<string, MissionState>;
}

export const emptyMission = (): MissionState => ({ notes: {}, hyps: [], scratch: '', patches: {}, breakpoints: [], hintsUsed: 0, wrong: 0, solved: false, xp: 0, env: null });

export function loadState(): TeardownState {
  try {
    const raw = localStorage.getItem(KEY);
    const p = raw ? (JSON.parse(raw) as Partial<TeardownState>) : {};
    const binary: Record<string, MissionState> = {};
    for (const [id, m] of Object.entries(p.binary ?? {})) binary[id] = { ...emptyMission(), ...(m as MissionState) };
    return { binary };
  } catch {
    return { binary: {} };
  }
}

export function saveState(s: TeardownState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: progress just won't persist */
  }
}

/** XP for a solve: full marks, a bonus for a clean first try, less for each hint. */
export function xpFor(wrong: number, hints: number): number {
  const clean = wrong === 0 && hints === 0 ? BONUS_XP : 0;
  return Math.max(MIN_XP, BASE_XP + clean - hints * HINT_COST - wrong * 5);
}

export const totalXp = (s: TeardownState) => Object.values(s.binary).reduce((a, m) => a + (m.solved ? m.xp : 0), 0);
export const solvedCount = (s: TeardownState) => Object.values(s.binary).filter((m) => m.solved).length;

const SESSION_INTRO = 'iw.teardown.intro';
export const introSeen = () => { try { return sessionStorage.getItem(SESSION_INTRO) === '1'; } catch { return false; } };
export const markIntroSeen = () => { try { sessionStorage.setItem(SESSION_INTRO, '1'); } catch { /* ignore */ } };

export const RANKS = [
  { at: 0, title: 'Tinkerer' },
  { at: 100, title: 'Bench Tech' },
  { at: 250, title: 'Disassembler' },
  { at: 375, title: 'Reverse Engineer' },
];

export function rankFor(xp: number) {
  let i = 0;
  RANKS.forEach((r, idx) => { if (xp >= r.at) i = idx; });
  const next = RANKS[i + 1] ?? null;
  const pct = next ? ((xp - RANKS[i]!.at) / (next.at - RANKS[i]!.at)) * 100 : 100;
  return { title: RANKS[i]!.title, next, pct };
}
