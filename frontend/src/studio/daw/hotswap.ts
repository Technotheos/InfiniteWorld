/* Hot-swap as a small state machine, so the keyboard behaviour is exact and testable.
 *
 *   Q          enter (or leave, reverting) on the chosen drum track
 *   Up / Down  step through the matching sounds; each one is loaded onto the track straight away, loop still playing
 *   Enter      commit the current sound
 *   Esc        revert to whatever was there before
 *
 * The reducers return the new state plus what the audio side should do, so this file never touches audio. */

import type { Role } from './features';

/** Which sound roles make sense on each drum track. Tracks 5 and 6 (bass, lead) are synthesised, so they are not swappable. */
export const TRACK_ROLES: Record<number, Role[]> = {
  0: ['kick', '808'],
  1: ['snare', 'clap'],
  2: ['clap', 'snare'],
  3: ['hat'],
  4: ['hat'],
  7: ['perc', 'kick', 'snare'],
};
export const SWAPPABLE_TRACKS = Object.keys(TRACK_ROLES).map(Number);

export interface HotSwapState {
  active: boolean;
  target: number | null;
  candidates: string[];
  index: number;
  /** what was on the track when hot-swap began (null is the room's kit sound) */
  previous: string | null;
  /** the sound each track holds now, by id (null is the kit) */
  held: Record<number, string | null>;
}

export type Effect = { kind: 'load'; track: number; id: string } | { kind: 'restore'; track: number; id: string | null } | { kind: 'none' };

export const initial = (): HotSwapState => ({ active: false, target: null, candidates: [], index: -1, previous: null, held: {} });

export function enter(st: HotSwapState, target: number, candidates: string[]): HotSwapState {
  const cur = st.held[target] ?? null;
  return { ...st, active: true, target, candidates, previous: cur, index: cur ? candidates.indexOf(cur) : -1 };
}

export function step(st: HotSwapState, dir: 1 | -1): { st: HotSwapState; effect: Effect } {
  if (!st.active || st.target == null || !st.candidates.length) return { st, effect: { kind: 'none' } };
  const n = st.candidates.length;
  const index = st.index < 0 ? (dir === 1 ? 0 : n - 1) : (st.index + dir + n) % n;
  const id = st.candidates[index]!;
  return { st: { ...st, index, held: { ...st.held, [st.target]: id } }, effect: { kind: 'load', track: st.target, id } };
}

export function commit(st: HotSwapState): HotSwapState {
  return { ...st, active: false, target: null, candidates: [], index: -1, previous: null };
}

export function revert(st: HotSwapState): { st: HotSwapState; effect: Effect } {
  if (!st.active || st.target == null) return { st, effect: { kind: 'none' } };
  const t = st.target;
  return { st: { ...commit(st), held: { ...st.held, [t]: st.previous } }, effect: { kind: 'restore', track: t, id: st.previous } };
}

/** Go back to the room's own kit sound on a track. */
export function clearTrack(st: HotSwapState, track: number): { st: HotSwapState; effect: Effect } {
  return { st: { ...st, held: { ...st.held, [track]: null } }, effect: { kind: 'restore', track, id: null } };
}
