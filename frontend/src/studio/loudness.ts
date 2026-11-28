/* Loudness and clipping measurement for exports. Pure functions on Float32 samples.
 *
 * Integrated loudness follows ITU-R BS.1770-4 (the K-weighting filter, 400 ms blocks with 75% overlap, the
 * -70 LUFS absolute gate and the -10 LU relative gate), which is what streaming services measure with.
 * Peak here is the SAMPLE peak. A true-peak reading needs oversampling, so a file can read a little hotter
 * after a lossy encode than the number shown. That is why the safe ceiling used by the export is -1 dBFS. */

export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** The two K-weighting stages for a given sample rate (coefficients as published in BS.1770 and its reference implementations). */
export function kWeighting(fs: number): [Biquad, Biquad] {
  // stage 1: a high shelf that models the head
  const f1 = 1681.974450955533;
  const g1 = 3.999843853973347;
  const q1 = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f1) / fs);
  const vh = Math.pow(10, g1 / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0 = 1 + k1 / q1 + k1 * k1;
  const shelf: Biquad = {
    b0: (vh + (vb * k1) / q1 + k1 * k1) / a0,
    b1: (2 * (k1 * k1 - vh)) / a0,
    b2: (vh - (vb * k1) / q1 + k1 * k1) / a0,
    a1: (2 * (k1 * k1 - 1)) / a0,
    a2: (1 - k1 / q1 + k1 * k1) / a0,
  };
  // stage 2: a high-pass at about 38 Hz
  const f2 = 38.13547087602444;
  const q2 = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * f2) / fs);
  const d = 1 + k2 / q2 + k2 * k2;
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (k2 * k2 - 1)) / d, a2: (1 - k2 / q2 + k2 * k2) / d };
  return [shelf, hp];
}

function filter(x: Float32Array, c: Biquad): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    const yi = c.b0 * xi + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = xi;
    y2 = y1;
    y1 = yi;
    y[i] = yi;
  }
  return y;
}

const lufs = (meanSquareSum: number) => -0.691 + 10 * Math.log10(meanSquareSum);

/** Integrated loudness in LUFS for one or two channels. Returns -Infinity for silence. */
export function integratedLoudness(channels: Float32Array[], fs: number): number {
  const [s1, s2] = kWeighting(fs);
  const weighted = channels.map((ch) => filter(Float32Array.from(filter(ch, s1)), s2));
  const len = weighted[0]?.length ?? 0;
  const block = Math.round(0.4 * fs);
  const hop = Math.round(0.1 * fs);
  if (len < block) return -Infinity;
  // running sums of squares make every block O(channels)
  const prefix = weighted.map((w) => {
    const p = new Float64Array(len + 1);
    for (let i = 0; i < len; i++) p[i + 1] = p[i]! + w[i]! * w[i]!;
    return p;
  });
  const blocks: number[] = [];
  for (let start = 0; start + block <= len; start += hop) {
    let z = 0;
    for (const p of prefix) z += (p[start + block]! - p[start]!) / block; // channel weights are 1 for left and right
    blocks.push(z);
  }
  const abs = blocks.filter((z) => lufs(z) > -70);
  if (!abs.length) return -Infinity;
  const rel = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const gated = abs.filter((z) => lufs(z) > rel);
  if (!gated.length) return -Infinity;
  return lufs(gated.reduce((a, b) => a + b, 0) / gated.length);
}

export interface Meter {
  lufs: number; // integrated loudness
  peakDb: number; // sample peak, dBFS
  clipped: number; // samples at or beyond full scale
  /** Longest run of consecutive clipped samples. A single touch is harmless; a long run is audible distortion. */
  longestClip: number;
  silent: boolean;
}

const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

export function measure(channels: Float32Array[], fs: number): Meter {
  let peak = 0;
  let clipped = 0;
  let longest = 0;
  for (const ch of channels) {
    let run = 0;
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]!);
      if (a > peak) peak = a;
      if (a >= 0.999) {
        clipped++;
        run++;
        if (run > longest) longest = run;
      } else run = 0;
    }
  }
  return { lufs: integratedLoudness(channels, fs), peakDb: db(peak), clipped, longestClip: longest, silent: peak === 0 };
}

export type Verdict = { level: 'ok' | 'warn' | 'bad'; text: string };

/** Plain-language findings about a render, for the export panel. */
export function verdicts(m: Meter): Verdict[] {
  const out: Verdict[] = [];
  if (m.silent) return [{ level: 'bad', text: 'This render is silent. Add notes or beats and check that nothing is muted.' }];
  if (m.clipped > 0) {
    out.push({
      level: m.longestClip >= 3 ? 'bad' : 'warn',
      text: `Clipping: ${m.clipped.toLocaleString()} sample${m.clipped === 1 ? '' : 's'} hit full scale${m.longestClip >= 3 ? ', in runs long enough to hear as distortion' : ''}. Turn the loudest channel or the master down.`,
    });
  } else if (m.peakDb > -1) {
    out.push({ level: 'warn', text: `Peaks reach ${m.peakDb.toFixed(1)} dBFS. Lossy encoding can push that over full scale. Aim for -1 dBFS or lower.` });
  } else out.push({ level: 'ok', text: `No clipping. Peak ${m.peakDb.toFixed(1)} dBFS.` });
  if (Number.isFinite(m.lufs)) {
    if (m.lufs < -20) out.push({ level: 'warn', text: `Quiet: ${m.lufs.toFixed(1)} LUFS. Most releases sit between -14 and -9.` });
    else if (m.lufs > -8) out.push({ level: 'warn', text: `Very loud: ${m.lufs.toFixed(1)} LUFS. Streaming services will turn it down.` });
    else out.push({ level: 'ok', text: `Loudness ${m.lufs.toFixed(1)} LUFS.` });
  }
  return out;
}

/** Gain (linear) that moves a render to a loudness target without any sample exceeding the ceiling. */
export function gainForTarget(m: Meter, targetLufs: number, ceilingDb = -1): { gain: number; reached: boolean } {
  if (!Number.isFinite(m.lufs) || !Number.isFinite(m.peakDb)) return { gain: 1, reached: false };
  const wanted = targetLufs - m.lufs;
  const allowed = ceilingDb - m.peakDb; // how far up the peak may go
  const dbGain = Math.min(wanted, allowed);
  return { gain: Math.pow(10, dbGain / 20), reached: wanted <= allowed + 1e-9 };
}
