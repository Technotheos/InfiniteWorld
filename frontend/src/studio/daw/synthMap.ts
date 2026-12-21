/* The macro synth's six faceplate knobs (0..100) turned into real parameters. Pure maths, so the feel of each knob
 * is tested and the synth file is only wiring. */

export interface Macros {
  /** saw to square blend, and how wide the unison spreads */
  shape: number;
  cutoff: number;
  resonance: number;
  /** pluck to pad: one knob moves attack, decay, sustain, release and the filter sweep together */
  env: number;
  drive: number;
  /** reverb send */
  space: number;
}

export const DEFAULT_MACROS: Macros = { shape: 35, cutoff: 62, resonance: 18, env: 25, drive: 20, space: 22 };

export interface SynthParams {
  squareMix: number;
  unisonCents: number;
  cutoffHz: number;
  q: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  /** filter envelope depth in octaves */
  filterOctaves: number;
  driveK: number;
  spaceGain: number;
}

const c01 = (v: number) => Math.min(1, Math.max(0, v / 100));

export function macroParams(m: Macros): SynthParams {
  const shape = c01(m.shape);
  const env = c01(m.env);
  return {
    squareMix: shape,
    unisonCents: 4 + 18 * shape,
    cutoffHz: 80 * Math.pow(18000 / 80, c01(m.cutoff)),
    q: 0.5 + Math.pow(c01(m.resonance), 2) * 14,
    attack: 0.003 * Math.pow(400, env),
    decay: 0.12 * Math.pow(14, env),
    sustain: 0.2 + 0.7 * env,
    release: 0.08 + 0.9 * env,
    filterOctaves: 0.5 + 3 * (1 - env),
    driveK: 1 + c01(m.drive) * 9,
    spaceGain: c01(m.space) * 0.6,
  };
}

/** Tempo-synced LFO rate: one cycle per `beats` beats. */
export const lfoHz = (bpm: number, beats: number) => bpm / 60 / beats;

export const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
/** MIDI velocity 1..127 to a gain with a gentle curve. */
export const velGain = (v: number) => Math.pow(Math.min(127, Math.max(1, v)) / 127, 1.6);
