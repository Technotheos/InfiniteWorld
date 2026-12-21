/* Sound analysis for the browser: a compact acoustic fingerprint per sound, a role guess, mood tags and a
 * similarity ranking. Pure maths on mono Float32 samples, so it runs on import without an audio context. */

export type Role = 'kick' | 'snare' | 'clap' | 'hat' | 'perc' | '808' | 'bass' | 'keys' | 'lead' | 'pad' | 'pluck' | 'vocal' | 'fx' | 'loop';
export const ROLES: Role[] = ['kick', 'snare', 'clap', 'hat', 'perc', '808', 'bass', 'keys', 'lead', 'pad', 'pluck', 'vocal', 'fx', 'loop'];

export interface Features {
  durationMs: number;
  rmsDb: number;
  peakDb: number;
  crestDb: number;
  attackMs: number;
  decayMs: number;
  centroidHz: number;
  flatness: number;
  rolloffHz: number;
  /** energy share: sub 20-80, low-mid 80-500, mid 500-2k, presence 2k-6k, air 6k-20k */
  bands: [number, number, number, number, number];
  zcr: number;
  mfcc: number[];
  /** dominant pitch class 0..11 when the sound is tonal, else undefined */
  pitchClass?: number;
}

export const EMBED_DIM = 32;
const ANALYSE_SEC = 1.5;
const FFT = 2048;

/* ---- FFT -------------------------------------------------------------------------------------------- */

/** In-place radix-2 FFT. re and im must have a power-of-two length. */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Mean magnitude spectrum (bins 0..N/2) over a few Hann-windowed frames starting near the loudest part. */
function spectrum(x: Float32Array, from: number): Float64Array {
  const half = FFT / 2;
  const acc = new Float64Array(half);
  const win = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT - 1)));
  let frames = 0;
  for (let f = 0; f < 4; f++) {
    const s = from + f * (FFT / 2);
    if (s + FFT > x.length && f > 0) break;
    const re = new Float64Array(FFT);
    const im = new Float64Array(FFT);
    for (let i = 0; i < FFT; i++) re[i] = (x[s + i] ?? 0) * win[i]!;
    fft(re, im);
    for (let k = 0; k < half; k++) acc[k] = acc[k]! + Math.hypot(re[k]!, im[k]!);
    frames++;
  }
  for (let k = 0; k < half; k++) acc[k] = acc[k]! / Math.max(1, frames);
  return acc;
}

const hzToMel = (h: number) => 2595 * Math.log10(1 + h / 700);
const melToHz = (m: number) => 700 * (Math.pow(10, m / 2595) - 1);

/** 13 MFCCs: 26 mel filters over the magnitude spectrum, log, then a DCT-II. */
export function mfcc(mag: Float64Array, fs: number, n = 13): number[] {
  const filters = 26;
  const maxHz = Math.min(fs / 2, 16000);
  const pts = Array.from({ length: filters + 2 }, (_, i) => melToHz((hzToMel(60) + ((hzToMel(maxHz) - hzToMel(60)) * i) / (filters + 1))));
  const bin = (h: number) => (h / (fs / 2)) * (mag.length - 1);
  const logE = new Array<number>(filters).fill(0);
  for (let m = 0; m < filters; m++) {
    const a = bin(pts[m]!);
    const b = bin(pts[m + 1]!);
    const c = bin(pts[m + 2]!);
    let e = 0;
    for (let k = Math.max(0, Math.floor(a)); k <= Math.min(mag.length - 1, Math.ceil(c)); k++) {
      const w = k < b ? (k - a) / Math.max(1e-9, b - a) : (c - k) / Math.max(1e-9, c - b);
      if (w > 0) e += w * mag[k]! * mag[k]!;
    }
    logE[m] = Math.log(e + 1e-9);
  }
  return Array.from({ length: n }, (_, i) => logE.reduce((s, v, m) => s + v * Math.cos((Math.PI * i * (m + 0.5)) / filters), 0) / filters);
}

const db = (v: number) => 20 * Math.log10(Math.max(1e-9, v));

/* ---- extraction -------------------------------------------------------------------------------------- */

export function extract(samples: Float32Array, fs: number): Features {
  const total = samples.length;
  const x = samples.subarray(0, Math.min(total, Math.floor(ANALYSE_SEC * fs)));
  let peak = 0;
  let peakAt = 0;
  let sq = 0;
  let zc = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]!);
    if (a > peak) {
      peak = a;
      peakAt = i;
    }
    sq += x[i]! * x[i]!;
    if (i && x[i]! * x[i - 1]! < 0) zc++;
  }
  const rms = Math.sqrt(sq / Math.max(1, x.length));
  // the true peak is over the whole sound, not only the analysed part (a slow pad peaks late)
  let fullPeak = peak;
  for (let i = x.length; i < total; i++) fullPeak = Math.max(fullPeak, Math.abs(samples[i]!));

  // a 2 ms smoothed envelope gives stable attack and decay times
  const w = Math.max(1, Math.round(0.002 * fs));
  const env = new Float32Array(Math.ceil(x.length / w));
  for (let i = 0; i < env.length; i++) {
    let m = 0;
    for (let j = i * w; j < Math.min(x.length, (i + 1) * w); j++) m = Math.max(m, Math.abs(x[j]!));
    env[i] = m;
  }
  const ePeak = Math.max(1e-9, ...env);
  const onset = env.findIndex((v) => v >= 0.1 * ePeak);
  const top = env.findIndex((v, i) => i >= Math.max(0, onset) && v >= 0.9 * ePeak);
  let end = env.length - 1;
  for (let i = env.length - 1; i > top; i--) if (env[i]! >= 0.1 * ePeak) { end = i; break; }
  const attackMs = Math.max(0, ((top - Math.max(0, onset)) * w * 1000) / fs);
  const decayMs = Math.max(0, ((end - top) * w * 1000) / fs);

  const mag = spectrum(x, Math.max(0, Math.min(x.length - FFT, peakAt - 64)));
  const binHz = fs / FFT;
  let sum = 0;
  let wsum = 0;
  let logSum = 0;
  let cnt = 0;
  for (let k = 1; k < mag.length; k++) {
    sum += mag[k]!;
    wsum += mag[k]! * k * binHz;
    logSum += Math.log(mag[k]! + 1e-12);
    cnt++;
  }
  const centroidHz = sum > 0 ? wsum / sum : 0;
  const flatness = sum > 0 ? Math.exp(logSum / cnt) / (sum / cnt) : 0;
  let acc = 0;
  let rolloffHz = 0;
  for (let k = 1; k < mag.length; k++) {
    acc += mag[k]!;
    if (acc >= 0.85 * sum) { rolloffHz = k * binHz; break; }
  }
  const edges = [20, 80, 500, 2000, 6000, 20000];
  const e2 = new Array<number>(5).fill(0);
  let eTot = 1e-12;
  for (let k = 1; k < mag.length; k++) {
    const h = k * binHz;
    const p = mag[k]! * mag[k]!;
    eTot += p;
    for (let b = 0; b < 5; b++) if (h >= edges[b]! && h < edges[b + 1]!) e2[b] = e2[b]! + p;
  }
  const bands = e2.map((v) => v / eTot) as Features['bands'];

  // pitch: strongest peak in 30..2000 Hz, only when the sound is tonal
  let pitchClass: number | undefined;
  if (flatness < 0.2) {
    let best = 0;
    let bestK = 0;
    for (let k = Math.ceil(30 / binHz); k < Math.min(mag.length, Math.floor(2000 / binHz)); k++) if (mag[k]! > best) { best = mag[k]!; bestK = k; }
    if (bestK > 0) {
      const midi = 69 + 12 * Math.log2((bestK * binHz) / 440);
      pitchClass = ((Math.round(midi) % 12) + 12) % 12;
    }
  }
  return {
    durationMs: (total * 1000) / fs,
    rmsDb: db(rms),
    peakDb: db(fullPeak),
    crestDb: db(fullPeak) - db(rms),
    attackMs,
    decayMs,
    centroidHz,
    flatness,
    rolloffHz,
    bands,
    zcr: zc / Math.max(1, x.length),
    mfcc: mfcc(mag, fs),
    pitchClass,
  };
}

/* ---- role and tags ----------------------------------------------------------------------------------- */

/**
 * A first guess from the shape of the sound, used as a browsing label (the user can still search by name).
 * Flatness splits noise from tone; then attack, tail length and the share of energy in the low and high bands
 * separate the families. Spectral centroid is a poor guide here because broadband noise pushes it very high.
 */
export function classify(f: Features): Role {
  const low = f.bands[0] + f.bands[1];
  const high = f.bands[3] + f.bands[4];
  const sustained = f.durationMs > 0 ? f.decayMs / f.durationMs : 0;
  if (f.durationMs > 4000) return 'loop';

  if (f.flatness >= 0.5) {
    // noisy: drums and effects
    if (f.durationMs > 1500 || f.attackMs > 300) return 'fx';
    if (high > 0.8 && low < 0.05 && f.attackMs < 20) return 'hat';
    if (f.attackMs >= 20 && f.durationMs < 800) return 'clap';
    if (f.attackMs < 20 && low > 0.1 && f.durationMs < 800) return 'snare';
    return f.durationMs > 400 ? 'fx' : 'perc';
  }

  // tonal
  if (f.attackMs > 150 && f.durationMs > 1500) return 'pad';
  if (low > 0.8 && f.centroidHz < 1500) {
    if (f.attackMs >= 10) return 'bass';
    return f.durationMs > 1300 ? '808' : 'kick';
  }
  if (f.centroidHz > 2500 && sustained > 0.85 && f.durationMs < 1500) return 'lead';
  if (f.attackMs <= 25 && f.decayMs < 900) return f.centroidHz < 700 ? 'bass' : 'pluck';
  if (f.centroidHz < 1500) return 'keys';
  return 'lead';
}

export function tagsFor(f: Features): string[] {
  const t: string[] = [];
  if (f.attackMs < 6 && f.crestDb > 12) t.push('punchy');
  if (f.durationMs < 250) t.push('short');
  else if (f.durationMs > 1200) t.push('long');
  if (f.centroidHz < 900) t.push('dark');
  else if (f.centroidHz > 4500) t.push('bright');
  if (f.bands[4] > 0.25) t.push('airy');
  if (f.bands[0] > 0.45) t.push('sub-heavy');
  t.push(f.flatness > 0.15 ? 'noisy' : 'tonal');
  if (f.attackMs > 60) t.push('soft');
  return t;
}

/* ---- embedding and similarity ------------------------------------------------------------------------ */

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const logNorm = (v: number, lo: number, hi: number) => clamp01((Math.log(Math.max(v, lo)) - Math.log(lo)) / (Math.log(hi) - Math.log(lo)));

/** 32 floats, each scaled to roughly 0..1 so no single feature dominates a distance. */
export function embedding(f: Features): Float32Array {
  const e = new Float32Array(EMBED_DIM);
  const v = [
    logNorm(f.centroidHz, 60, 12000),
    clamp01(f.flatness * 2),
    logNorm(f.rolloffHz, 100, 18000),
    ...f.bands,
    logNorm(f.attackMs, 0.5, 400),
    logNorm(f.decayMs, 10, 4000),
    clamp01(f.crestDb / 30),
    clamp01((f.rmsDb + 60) / 60),
    clamp01(f.zcr * 4),
    logNorm(f.durationMs, 20, 6000),
    ...f.mfcc.map((m, i) => clamp01(0.5 + m / (i === 0 ? 40 : 8))),
  ];
  for (let i = 0; i < EMBED_DIM; i++) e[i] = v[i] ?? 0;
  return e;
}

export const cosine = (a: Float32Array, b: Float32Array) => {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return d / (Math.sqrt(na * nb) || 1);
};

/**
 * Rank every other sound by how close it is to `query`. The library's mean is subtracted first, because raw
 * 0..1 features all point the same way and would make every cosine look high.
 */
export function rankSimilar<T extends { id: string; embedding: Float32Array }>(query: T, items: T[]): { item: T; score: number }[] {
  const mean = new Float32Array(EMBED_DIM);
  for (const it of items) for (let i = 0; i < EMBED_DIM; i++) mean[i] = mean[i]! + it.embedding[i]! / Math.max(1, items.length);
  const center = (v: Float32Array) => v.map((x, i) => x - mean[i]!) as Float32Array;
  const q = center(query.embedding);
  return items
    .filter((it) => it.id !== query.id)
    .map((item) => ({ item, score: cosine(q, center(item.embedding)) }))
    .sort((a, b) => b.score - a.score);
}

/** Playback-gain that brings a sound to a common loudness, capped so a quiet file cannot clip when boosted. */
export function normalizeGain(rmsDb: number, peakDb: number, targetRmsDb = -20): number {
  const wantDb = targetRmsDb - rmsDb;
  const headroomDb = -1 - peakDb;
  return Math.pow(10, Math.min(wantDb, headroomDb, 12) / 20);
}

/** Semitone shift (-6..+5) that moves a detected pitch class to the project key's root. */
export function semitoneToKey(pitchClass: number, keyRoot: number): number {
  let d = (((keyRoot - pitchClass) % 12) + 12) % 12;
  if (d > 5) d -= 12;
  return d;
}
