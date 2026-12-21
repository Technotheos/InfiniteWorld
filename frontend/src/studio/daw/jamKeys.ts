/* The computer keyboard as a piano, and the maths for note repeat. Keys are read by physical position
 * (KeyboardEvent.code), so the layout is the same on QWERTY and AZERTY. */

import { lockPitch, PITCH_MAX, PITCH_MIN, type Key } from '../theory';

/** Home row is the white keys, the row above is the black keys, like Ableton's computer keyboard. */
export const KEY_SEMITONE: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
  KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
};

export const OCTAVE_MIN = 1;
export const OCTAVE_MAX = 7;

/** MIDI pitch for a key press, optionally snapped into the room's scale. `octave` 4 puts A on middle C (60). */
export function keyToPitch(code: string, octave: number, key: Key | null): number | null {
  const s = KEY_SEMITONE[code];
  if (s == null) return null;
  const raw = (octave + 1) * 12 + s;
  const p = key && key.lock ? lockPitch(key, raw) : raw;
  return Math.min(PITCH_MAX, Math.max(PITCH_MIN, p));
}

export const clampOctave = (o: number) => Math.min(OCTAVE_MAX, Math.max(OCTAVE_MIN, o));
export const clampVel = (v: number) => Math.min(127, Math.max(10, Math.round(v)));

export const REPEAT_DIVS = [
  { id: '1/4', perBeat: 1 },
  { id: '1/8', perBeat: 2 },
  { id: '1/16', perBeat: 4 },
  { id: '1/32', perBeat: 8 },
] as const;

/**
 * Seconds from now until the next repeat hit that lands on the clock's grid, so a held key stays in time with the
 * loop. `beat` is the song position in beats, `bpm` the tempo.
 */
export function secondsToNextRepeat(beat: number, bpm: number, perBeat: number): number {
  const next = Math.ceil(beat * perBeat - 1e-9) / perBeat;
  return ((next - beat) * 60) / bpm;
}

/** The computer-keyboard shortcuts as a list, so the UI and the key handler cannot disagree. */
export const SHORTCUTS: { keys: string; does: string }[] = [
  { keys: 'A S D F G H J K L', does: 'Play white keys' },
  { keys: 'W E T Y U O P', does: 'Play black keys' },
  { keys: 'Z / X', does: 'Octave down / up' },
  { keys: 'C / V', does: 'Velocity down / up' },
  { keys: 'Q', does: 'Hot-swap the picked drum track' },
  { keys: '↑ / ↓', does: 'Step through sounds while hot-swapping' },
  { keys: 'Enter / Esc', does: 'Keep / revert the swapped sound' },
  { keys: 'Space', does: 'Play or pause (host)' },
];
