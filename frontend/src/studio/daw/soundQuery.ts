/* Searching, filtering and "roll a kit" over the sound list. Pure, so the browser UI stays thin and this is testable. */

import type { Role } from './features';
import { SWAPPABLE_TRACKS, TRACK_ROLES } from './hotswap';

export interface SoundLike {
  id: string;
  name: string;
  role: Role;
  tags: string[];
  favorite: boolean;
  durationMs: number;
}

export interface Query {
  text: string;
  roles: Role[];
  tags: string[];
  favOnly: boolean;
}

export const emptyQuery = (): Query => ({ text: '', roles: [], tags: [], favOnly: false });

/** Every word typed must appear in the name, role or a tag; every chosen tag must be present; a role chip narrows to those roles. */
export function filterSounds<T extends SoundLike>(items: T[], q: Query): T[] {
  const words = q.text.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((s) => {
    if (q.favOnly && !s.favorite) return false;
    if (q.roles.length && !q.roles.includes(s.role)) return false;
    if (q.tags.length && !q.tags.every((t) => s.tags.includes(t))) return false;
    if (!words.length) return true;
    const hay = `${s.name} ${s.role} ${s.tags.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The tags present in a list, most common first, for the filter chips. */
export function tagCounts(items: SoundLike[]): [string, number][] {
  const m = new Map<string, number>();
  for (const s of items) for (const t of s.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const MOODS = ['punchy', 'dark', 'bright', 'soft', 'short'];

/** One-click idea: pick a mood, then a sound for every swappable drum track that fits it (falling back to any that fits the role). */
export function rollKit<T extends SoundLike>(items: T[], rand: () => number = Math.random): { mood: string; picks: Record<number, string> } {
  const mood = MOODS[Math.floor(rand() * MOODS.length)]!;
  const picks: Record<number, string> = {};
  const used = new Set<string>();
  for (const track of SWAPPABLE_TRACKS) {
    const roles = TRACK_ROLES[track]!;
    const fit = items.filter((s) => roles.includes(s.role) && !used.has(s.id));
    if (!fit.length) continue;
    let pool = fit.filter((s) => s.tags.includes(mood));
    if (track === 4) pool = (pool.length ? pool : fit).filter((s) => s.durationMs > 250);
    if (!pool.length) pool = fit;
    const pick = pool[Math.floor(rand() * pool.length)]!;
    picks[track] = pick.id;
    used.add(pick.id);
  }
  return { mood, picks };
}
