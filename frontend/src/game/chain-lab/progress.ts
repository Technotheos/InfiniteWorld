/** Mission progress, stored per browser. Shared by the room and the Home hub. */
export const STORAGE_KEY = 'iw.missions.v1';

/** XP for charting a mission, and the bonus for each clean stage (no hint or wrong guess). */
export const BASE_XP = 100;
export const BONUS_XP = 25;

/** mission id -> XP earned */
export type Progress = Record<string, number>;

export function loadProgress(): Progress {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Progress) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveProgress(p: Progress): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: progress simply won't persist */
  }
}

/** Where you were inside a mission, so closing the tab does not send you back to the briefing. */
export interface RunState {
  stage: string;
  unlocked: number;
  patched: boolean;
  picked: number[];
  auditTries: number;
  hintUsed: boolean;
  auditSolved: boolean;
  auditMsg: { tone: 'ok' | 'bad'; text: string } | null;
  chosen: string | null;
  patchTries: number;
  patchSolved: boolean;
  patchMsg: { tone: 'ok' | 'bad'; text: string } | null;
}

const RUN_KEY = (id: string) => `iw.chain.run.${id.toLowerCase().replace(/[^a-z0-9-]/g, '')}`;
const STAGE_IDS = ['brief', 'replay', 'audit', 'patch'];
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1000 ? Math.floor(v) : d);
const msg = (v: unknown) => {
  const m = v as { tone?: unknown; text?: unknown } | null;
  return m && (m.tone === 'ok' || m.tone === 'bad') && typeof m.text === 'string' ? { tone: m.tone as 'ok' | 'bad', text: m.text.slice(0, 600) } : null;
};

export function loadRun(id: string): RunState | null {
  try {
    const raw = window.localStorage.getItem(RUN_KEY(id));
    const r = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (!r || typeof r.stage !== 'string' || !STAGE_IDS.includes(r.stage)) return null; // the debrief is never resumed
    return {
      stage: r.stage,
      unlocked: Math.min(num(r.unlocked), 3),
      patched: r.patched === true,
      picked: Array.isArray(r.picked) ? r.picked.filter((n): n is number => typeof n === 'number').slice(0, 64) : [],
      auditTries: num(r.auditTries),
      hintUsed: r.hintUsed === true,
      auditSolved: r.auditSolved === true,
      auditMsg: msg(r.auditMsg),
      chosen: typeof r.chosen === 'string' ? r.chosen.slice(0, 60) : null,
      patchTries: num(r.patchTries),
      patchSolved: r.patchSolved === true,
      patchMsg: msg(r.patchMsg),
    };
  } catch {
    return null;
  }
}
export function saveRun(id: string, r: RunState): void {
  try {
    window.localStorage.setItem(RUN_KEY(id), JSON.stringify(r));
  } catch {
    /* storage unavailable */
  }
}
export function clearRun(id: string): void {
  try {
    window.localStorage.removeItem(RUN_KEY(id));
  } catch {
    /* storage unavailable */
  }
}

export const totalXp = (p: Progress) => Object.values(p).reduce((a, b) => a + b, 0);

export const RANKS = [
  { at: 0, title: 'Stargazer' },
  { at: 100, title: 'Navigator' },
  { at: 300, title: 'Cartographer' },
  { at: 600, title: 'Astronomer' },
];

export function rankFor(xp: number) {
  let i = 0;
  RANKS.forEach((r, idx) => {
    if (xp >= r.at) i = idx;
  });
  const next = RANKS[i + 1] ?? null;
  const pct = next ? ((xp - RANKS[i].at) / (next.at - RANKS[i].at)) * 100 : 100;
  return { title: RANKS[i].title, next, pct };
}
