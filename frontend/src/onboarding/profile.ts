/**
 * The welcome tour's logic, with no React in it so scripts/onboarding-test.mjs can run it under plain Node.
 *
 * What the tour remembers (browser only, nothing secret):
 *   iw.welcome.v1    the answers: interests, experience, motion style, companion slug
 *   iw.welcome.seen  "1" once the person has finished or skipped the tour, so it is not pushed on them again
 * The username, email and password are NEVER stored here; they go to the server and nowhere else.
 */
import { paths } from '../router/routes';

/* -------------------------------------------------------------------------- */
/*  The choices                                                                */
/* -------------------------------------------------------------------------- */

export const INTEREST_IDS = ['security', 'ai', 'forensics', 'games', 'music', 'people'] as const;
export type InterestId = (typeof INTEREST_IDS)[number];

export const LEVEL_IDS = ['new', 'some', 'pro'] as const;
export type Level = (typeof LEVEL_IDS)[number];

export const VIBE_IDS = ['full', 'calm', 'minimal'] as const;
export type Vibe = (typeof VIBE_IDS)[number];

export const COMPANION_IDS = ['embo', 'jolt', 'sprig', 'none'] as const;
export type Companion = (typeof COMPANION_IDS)[number];

export interface InterestInfo {
  id: InterestId;
  label: string;
  emoji: string;
  blurb: string;
  /** Where "start here" goes for this interest. */
  path: string;
  title: string;
}

export const INTERESTS: readonly InterestInfo[] = [
  { id: 'security', label: 'Cybersecurity', emoji: '🛡️', blurb: 'Attack and defend a small web system, safely.', path: paths.labChain(), title: 'Chain Security Lab' },
  { id: 'ai', label: 'AI and machine learning', emoji: '🧠', blurb: 'See how models learn, and how they fail.', path: paths.labAi(), title: 'Deep AI Lab' },
  { id: 'forensics', label: 'Digital forensics', emoji: '🔎', blurb: 'Solve cases from logs, files and clues.', path: paths.labTrace(), title: 'Trace Lab' },
  { id: 'games', label: 'Games with friends', emoji: '🎮', blurb: 'Ciphers, mysteries and relic hunts, refereed by the server.', path: paths.home(), title: 'a game room' },
  { id: 'music', label: 'Making music', emoji: '🎹', blurb: 'A shared beat grid and piano roll you can jam on together.', path: paths.studio(), title: 'Starship Studio' },
  { id: 'people', label: 'Real conversations', emoji: '💬', blurb: 'Friends, profiles and chat, without the fake.', path: paths.home(), title: 'your Home' },
];

export const LEVELS: readonly { id: Level; label: string; hint: string }[] = [
  { id: 'new', label: 'Brand new', hint: 'I am just starting out.' },
  { id: 'some', label: 'Some experience', hint: 'I know the basics.' },
  { id: 'pro', label: 'Experienced', hint: 'Give me the hard stuff.' },
];

export const VIBES: readonly { id: Vibe; label: string; hint: string }[] = [
  { id: 'full', label: 'Full cosmos', hint: 'Moving stars, warp jumps and ambient glow.' },
  { id: 'calm', label: 'Calm', hint: 'Stars stay, motion effects go.' },
  { id: 'minimal', label: 'Minimal', hint: 'A still, quiet screen.' },
];

export interface Mission {
  title: string;
  why: string;
  path: string;
}

/** The first thing to do: the first interest picked decides it, and experience only changes the wording. */
export function recommend(interests: readonly InterestId[], level: Level | null): Mission {
  const first = INTERESTS.find((i) => i.id === interests[0]);
  if (!first) {
    return { title: 'Your Home', why: 'Look around, then pick a room, a lab or the studio.', path: paths.home() };
  }
  const tone =
    level === 'pro' ? 'You asked for the hard stuff, so go straight in.' : level === 'new' ? 'No experience needed: it explains as you go.' : 'A good place to build on what you know.';
  return { title: first.title, why: `${first.blurb} ${tone}`, path: first.path };
}

/** The three display settings the app already has (hooks/usePrefs.ts), set from one choice. */
export function prefsForVibe(v: Vibe): { starfield: boolean; warp: boolean; ambient: boolean } {
  if (v === 'full') return { starfield: true, warp: true, ambient: true };
  if (v === 'calm') return { starfield: true, warp: false, ambient: false };
  return { starfield: false, warp: false, ambient: false };
}

/* -------------------------------------------------------------------------- */
/*  Validation: the same rules as the server (auth.go) and components/Signup   */
/* -------------------------------------------------------------------------- */

export const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/;
export const MIN_PASSWORD = 12;
export const MAX_PASSWORD_BYTES = 72; // bcrypt's limit

export function validateUsername(raw: string): string | null {
  return USERNAME_RE.test(raw.trim()) ? null : 'Use 3 to 32 characters: letters, numbers, "_", "." or "-".';
}

/** A friendly first check. The server has the final say (it also rejects an address that is already taken). */
export function validateEmail(raw: string): string | null {
  const e = raw.trim();
  if (e.length === 0) return 'Enter your email address.';
  if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return 'That does not look like an email address.';
  return null;
}

export function validatePassword(pw: string): string | null {
  if (pw.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
  if (new TextEncoder().encode(pw).length > MAX_PASSWORD_BYTES) return `Password is too long (max ${MAX_PASSWORD_BYTES} bytes).`;
  return null;
}

/** 0 when too short, then 1 to 4. Cosmetic only; the server enforces length. */
export function passwordStrength(pw: string): number {
  if (pw.length < MIN_PASSWORD) return 0;
  let score = 1;
  if (pw.length >= 16) score++;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes >= 3) score++;
  if (pw.length >= 20) score++;
  return score;
}

/* -------------------------------------------------------------------------- */
/*  Username ideas                                                             */
/* -------------------------------------------------------------------------- */

const ADJECTIVES: Record<InterestId | 'default', readonly string[]> = {
  security: ['quiet', 'cipher', 'silent', 'zero', 'rusty'],
  ai: ['neural', 'curious', 'lucid', 'vector'],
  forensics: ['sharp', 'trace', 'amber', 'cold'],
  games: ['swift', 'lucky', 'bold', 'pixel'],
  music: ['mellow', 'echo', 'neon', 'lunar'],
  people: ['kind', 'warm', 'bright', 'open'],
  default: ['cosmic', 'wandering', 'stellar', 'gentle'],
};
const NOUNS = ['comet', 'orbit', 'falcon', 'otter', 'ember', 'nova', 'harbor', 'lantern', 'fox', 'signal'] as const;

/** A few names that fit the person's interests. `rng` is injectable so the test is deterministic. */
export function suggestUsernames(interests: readonly InterestId[], rng: () => number = Math.random, count = 3): string[] {
  const pick = <T,>(a: readonly T[]): T => a[Math.min(a.length - 1, Math.floor(rng() * a.length))]!;
  const out: string[] = [];
  for (let tries = 0; out.length < count && tries < 50; tries++) {
    const key = interests.length > 0 ? pick(interests) : 'default';
    const digits = String(Math.floor(rng() * 90) + 10);
    const name = `${pick(ADJECTIVES[key])}_${pick(NOUNS)}${digits}`;
    if (USERNAME_RE.test(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  What the browser remembers                                                 */
/* -------------------------------------------------------------------------- */

export interface WelcomeProfile {
  interests: InterestId[];
  level: Level | null;
  vibe: Vibe;
  companion: Companion;
}

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const PROFILE_KEY = 'iw.welcome.v1';
const SEEN_KEY = 'iw.welcome.seen';

function browserStorage(): KV | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked
  }
}

const has = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** Anything read back from storage is untrusted: keep only known values, once each. */
export function sanitizeProfile(raw: unknown): WelcomeProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const interests = Array.isArray(r.interests) ? Array.from(new Set(r.interests.filter((x): x is InterestId => has(INTEREST_IDS, x)))) : [];
  return {
    interests,
    level: has(LEVEL_IDS, r.level) ? r.level : null,
    vibe: has(VIBE_IDS, r.vibe) ? r.vibe : 'full',
    companion: has(COMPANION_IDS, r.companion) ? r.companion : 'embo',
  };
}

export function loadWelcome(storage: KV | null = browserStorage()): WelcomeProfile | null {
  try {
    const raw = storage?.getItem(PROFILE_KEY);
    return raw ? sanitizeProfile(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveWelcome(p: WelcomeProfile, storage: KV | null = browserStorage()): void {
  try {
    storage?.setItem(PROFILE_KEY, JSON.stringify(sanitizeProfile(p)));
  } catch {
    /* storage full or blocked: the answers just are not remembered */
  }
}

export function hasSeenWelcome(storage: KV | null = browserStorage()): boolean {
  try {
    return storage?.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markWelcomeSeen(storage: KV | null = browserStorage()): void {
  try {
    storage?.setItem(SEEN_KEY, '1');
  } catch {
    /* ignore */
  }
}
