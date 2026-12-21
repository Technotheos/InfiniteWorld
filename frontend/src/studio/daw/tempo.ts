/* Musical clock maths for the rig. Positions are integer ticks at 960 PPQ, never floating-point seconds, so
 * straight notes, triplets, quintuplets and swing all land on whole ticks. Ticks become sample frames only at
 * render time, by integrating across the tempo map. Pure functions: nothing here touches the audio context. */

export const PPQ = 960;

export interface TempoEvent {
  tick: number;
  bpm: number;
}

/** Sample frames in one tick at a tempo. 120 BPM, 48 kHz, 960 PPQ gives exactly 25. */
export const samplesPerTick = (bpm: number, fs: number, ppq = PPQ) => (60 * fs) / (bpm * ppq);

const sorted = (map: TempoEvent[]): TempoEvent[] => {
  const m = [...map].sort((a, b) => a.tick - b.tick);
  if (!m.length || m[0]!.tick !== 0) m.unshift({ tick: 0, bpm: m[0]?.bpm ?? 120 });
  return m;
};

/** Frame position (fractional) of a tick, integrating piecewise across the tempo map. */
export function tickToSample(map: TempoEvent[], tick: number, fs: number, ppq = PPQ): number {
  const m = sorted(map);
  let frames = 0;
  for (let i = 0; i < m.length; i++) {
    const a = m[i]!.tick;
    if (tick <= a) break;
    const b = i + 1 < m.length ? Math.min(m[i + 1]!.tick, tick) : tick;
    frames += (b - a) * samplesPerTick(m[i]!.bpm, fs, ppq);
    if (b === tick) break;
  }
  return frames;
}

/** The inverse: which tick a frame falls on (fractional). */
export function sampleToTick(map: TempoEvent[], frame: number, fs: number, ppq = PPQ): number {
  const m = sorted(map);
  let left = frame;
  for (let i = 0; i < m.length; i++) {
    const spt = samplesPerTick(m[i]!.bpm, fs, ppq);
    const next = m[i + 1];
    const span = next ? (next.tick - m[i]!.tick) * spt : Infinity;
    if (left <= span) return m[i]!.tick + left / spt;
    left -= span;
  }
  return m[m.length - 1]!.tick;
}

export interface LoopRegion {
  enabled: boolean;
  startTick: number;
  endTick: number;
}

/** One contiguous piece of a render block: which ticks it plays and where in the block it starts. */
export interface BlockSlice {
  tickStart: number;
  tickEnd: number;
  /** Frame offset inside the block where this slice begins (0 .. blockFrames-1). */
  frameOffset: number;
  frames: number;
}

/**
 * Map one render block to the ticks it covers. When the loop is on and the block crosses the loop end, the
 * block is split in two: the tail of the loop, then the start of the loop for the remainder. Events inside a
 * slice get an intra-block sample offset from `frameOffset` plus their distance from `tickStart`.
 */
export function blockSlices(map: TempoEvent[], fs: number, blockStartFrame: number, blockFrames: number, loop: LoopRegion): BlockSlice[] {
  const t0 = sampleToTick(map, blockStartFrame, fs);
  const t1 = sampleToTick(map, blockStartFrame + blockFrames, fs);
  if (!loop.enabled || loop.endTick <= loop.startTick || t1 <= loop.endTick || t0 >= loop.endTick) {
    return [{ tickStart: t0, tickEnd: t1, frameOffset: 0, frames: blockFrames }];
  }
  const firstFrames = Math.max(0, Math.min(blockFrames, Math.round(tickToSample(map, loop.endTick, fs) - tickToSample(map, t0, fs))));
  const rest = t1 - loop.endTick;
  return [
    { tickStart: t0, tickEnd: loop.endTick, frameOffset: 0, frames: firstFrames },
    { tickStart: loop.startTick, tickEnd: loop.startTick + rest, frameOffset: firstFrames, frames: blockFrames - firstFrames },
  ];
}

/** The intra-block frame of an event inside a slice. */
export function eventFrame(map: TempoEvent[], fs: number, slice: BlockSlice, tick: number): number {
  const f = slice.frameOffset + Math.round(tickToSample(map, tick, fs) - tickToSample(map, slice.tickStart, fs));
  return Math.max(0, Math.min(slice.frameOffset + slice.frames - 1, f));
}

/**
 * Swing as a non-destructive playback offset. Off-beat grid positions (odd indices of `grid` ticks) are
 * delayed by `amount * grid / 3`, so amount 1 on 16ths is a triplet feel (66 %). The stored grid is untouched.
 */
export function swingOffsetTicks(tick: number, grid: number, amount: number): number {
  const idx = Math.round(tick / grid);
  return idx % 2 !== 0 && Math.abs(tick - idx * grid) < 1e-6 ? Math.round((amount * grid) / 3) : 0;
}

/** The room stores swing as a percent (50 straight, 66 triplet). This is the same thing as an amount 0..1. */
export const swingAmountFromPercent = (percent: number) => Math.max(0, Math.min(1.5, (percent - 50) / (200 / 12)));

/** Bounded humanise, applied at playback so the stored grid stays exact. `rand` returns 0..1 and is injectable. */
export function humanize(tick: number, vel: number, tickJitter: number, velJitter: number, rand: () => number = Math.random) {
  return {
    tick: Math.max(0, Math.round(tick + (rand() * 2 - 1) * tickJitter)),
    vel: Math.max(1, Math.min(127, Math.round(vel + (rand() * 2 - 1) * velJitter))),
  };
}

/** Beats until the next grid line (`div` lines per beat: 1 quarter, 2 eighth, 4 sixteenth, 8 thirty-second). */
export const beatsToNextGrid = (beat: number, div: number) => (Math.ceil(beat * div - 1e-9) / div) - beat;

/** ms for N samples. */
export const samplesToMs = (n: number, fs: number) => (1000 * n) / fs;
