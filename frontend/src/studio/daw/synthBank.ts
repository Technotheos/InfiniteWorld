/* The built-in sound pack, generated from maths. Every sound is original, so there is nothing to license, and it
 * renders the same everywhere. Deterministic (seeded) so tests and favourites stay stable. */

export const BANK_RATE = 44100;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

const buf = (sec: number) => new Float32Array(Math.floor(sec * BANK_RATE));
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const TAU = Math.PI * 2;

/** Soft one-pole low-pass and high-pass helpers on a block. */
function lp(x: Float32Array, cutoff: number) {
  const a = 1 - Math.exp((-TAU * cutoff) / BANK_RATE);
  let y = 0;
  for (let i = 0; i < x.length; i++) { y += a * (x[i]! - y); x[i] = y; }
}
function hp(x: Float32Array, cutoff: number) {
  const a = Math.exp((-TAU * cutoff) / BANK_RATE);
  let px = 0;
  let py = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i]!; py = a * (py + v - px); px = v; x[i] = py; }
}
const fadeOut = (x: Float32Array, ms = 4) => {
  const n = Math.min(x.length, Math.floor((ms / 1000) * BANK_RATE));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] = x[x.length - 1 - i]! * (i / n);
};
const norm = (x: Float32Array, peak = 0.9) => {
  let m = 1e-9;
  for (const v of x) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] = (x[i]! / m) * peak;
  return x;
};

export function kick(f0: number, f1: number, decay: number, click: number, drive: number, seed: number) {
  const r = rng(seed);
  const x = buf(Math.max(0.3, decay * 1.6));
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    const f = f1 + (f0 - f1) * Math.exp(-t * 38);
    ph += (TAU * f) / BANK_RATE;
    let v = Math.sin(ph) * Math.exp(-t / (decay * 0.5));
    if (t < 0.006) v += (r() * 2 - 1) * click * (1 - t / 0.006);
    x[i] = Math.tanh(v * (1 + drive * 4));
  }
  fadeOut(x);
  return norm(x);
}

export function snare(tone: number, noiseAmt: number, decay: number, bright: number, seed: number) {
  const r = rng(seed);
  const x = buf(decay * 2 + 0.1);
  const n = new Float32Array(x.length);
  for (let i = 0; i < n.length; i++) n[i] = r() * 2 - 1;
  hp(n, bright);
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    const body = Math.sin(TAU * tone * t * (1 + 0.6 * Math.exp(-t * 60))) * Math.exp(-t / 0.05);
    x[i] = body * 0.7 + n[i]! * noiseAmt * Math.exp(-t / decay);
  }
  fadeOut(x);
  return norm(x);
}

export function clap(decay: number, center: number, seed: number) {
  const r = rng(seed);
  const x = buf(decay * 2 + 0.08);
  const n = new Float32Array(x.length);
  for (let i = 0; i < n.length; i++) n[i] = r() * 2 - 1;
  hp(n, center * 0.6);
  lp(n, center * 2.5);
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    const bursts = [0, 0.011, 0.022].reduce((s, o) => s + (t >= o ? Math.exp(-(t - o) / 0.006) : 0), 0);
    x[i] = n[i]! * (bursts * 0.5 + Math.exp(-Math.max(0, t - 0.033) / decay) * (t >= 0.033 ? 1 : 0));
  }
  fadeOut(x);
  return norm(x);
}

export function hat(decay: number, cutoff: number, seed: number) {
  const r = rng(seed);
  const x = buf(decay * 3 + 0.03);
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    let m = 0;
    for (const f of [3600, 5300, 6900, 8700, 10300]) m += Math.sign(Math.sin(TAU * f * t));
    x[i] = (m / 5 * 0.5 + (r() * 2 - 1) * 0.5) * Math.exp(-t / decay);
  }
  hp(x, cutoff);
  fadeOut(x, 2);
  return norm(x);
}

export function perc(f: number, decay: number, sweep: number, seed: number) {
  const r = rng(seed);
  const x = buf(decay * 4 + 0.05);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    ph += (TAU * f * (1 + sweep * Math.exp(-t * 40))) / BANK_RATE;
    x[i] = (Math.sin(ph) + (t < 0.004 ? (r() * 2 - 1) * 0.5 : 0)) * Math.exp(-t / decay);
  }
  fadeOut(x);
  return norm(x);
}

export function sub808(midi: number, decay: number, drive: number) {
  const x = buf(decay * 2.2);
  let ph = 0;
  const f = hz(midi);
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    ph += (TAU * (f * (1 + 1.5 * Math.exp(-t * 55)))) / BANK_RATE;
    x[i] = Math.tanh(Math.sin(ph) * Math.min(1, t * 400) * Math.exp(-t / decay) * (1 + drive * 3));
  }
  fadeOut(x, 8);
  return norm(x);
}

/** Karplus-Strong plucked string. */
export function pluck(midi: number, damp: number, seed: number) {
  const r = rng(seed);
  const x = buf(1.4);
  const n = Math.max(2, Math.round(BANK_RATE / hz(midi)));
  const line = Float32Array.from({ length: n }, () => r() * 2 - 1);
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const a = line[p]!;
    const b = line[(p + 1) % n]!;
    x[i] = a;
    line[p] = (a + b) * 0.5 * damp;
    p = (p + 1) % n;
  }
  fadeOut(x, 20);
  return norm(x);
}

/** Detuned saw stack through a swept low-pass: a pad when attack is slow, a lead when it is quick. */
export function saws(midi: number, sec: number, attack: number, cutoff: number, detune: number) {
  const x = buf(sec);
  const f = hz(midi);
  const ph = [0, 0, 0];
  const dt = [-detune, 0, detune].map((c) => Math.pow(2, c / 1200));
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    let s = 0;
    for (let v = 0; v < 3; v++) {
      ph[v] = (ph[v]! + (f * dt[v]!) / BANK_RATE) % 1;
      s += ph[v]! * 2 - 1;
    }
    x[i] = (s / 3) * Math.min(1, t / attack) * Math.min(1, (sec - t) / 0.25);
  }
  lp(x, cutoff);
  return norm(x, 0.8);
}

export function fxRiser(sec: number, seed: number) {
  const r = rng(seed);
  const x = buf(sec);
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE / sec;
    x[i] = (r() * 2 - 1) * t * t;
  }
  hp(x, 800);
  return norm(x, 0.8);
}
export function fxZap(f0: number, f1: number, decay: number) {
  const x = buf(decay * 2);
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t * 18))) / BANK_RATE;
    x[i] = Math.sign(Math.sin(ph)) * 0.6 * Math.exp(-t / decay);
  }
  fadeOut(x);
  return norm(x, 0.7);
}
export function fxImpact(seed: number) {
  const r = rng(seed);
  const x = buf(1.8);
  for (let i = 0; i < x.length; i++) {
    const t = i / BANK_RATE;
    x[i] = ((r() * 2 - 1) * 0.6 + Math.sin(TAU * 48 * t)) * Math.exp(-t / 0.5);
  }
  lp(x, 2500);
  fadeOut(x, 20);
  return norm(x);
}

export interface BankSound {
  id: string;
  name: string;
  make: () => Float32Array;
}

const s = (id: string, name: string, make: () => Float32Array): BankSound => ({ id: `bank:${id}`, name, make });

/** About fifty sounds, in the order they are listed in the browser. */
export const BANK: BankSound[] = [
  s('kick-deep', 'Deep Core Kick', () => kick(130, 40, 0.5, 0.2, 0.1, 1)),
  s('kick-punch', 'Pulse Drive Kick', () => kick(180, 52, 0.3, 0.7, 0.4, 2)),
  s('kick-boom', 'Orbit Boom Kick', () => kick(110, 36, 0.8, 0.1, 0.05, 3)),
  s('kick-tight', 'Photon Tight Kick', () => kick(200, 60, 0.18, 0.5, 0.2, 4)),
  s('kick-dirt', 'Dust Belt Kick', () => kick(150, 48, 0.35, 0.9, 0.9, 5)),
  s('kick-soft', 'Soft Moon Kick', () => kick(100, 45, 0.4, 0.05, 0, 6)),
  s('snare-crack', 'Plasma Crack Snare', () => snare(220, 0.9, 0.16, 1800, 7)),
  s('snare-dry', 'Dry Vector Snare', () => snare(190, 0.6, 0.09, 2500, 8)),
  s('snare-fat', 'Fat Nebula Snare', () => snare(170, 1.0, 0.28, 1200, 9)),
  s('snare-tight', 'Tight Quasar Snare', () => snare(260, 0.7, 0.07, 3200, 10)),
  s('snare-lo', 'Low Relay Snare', () => snare(150, 0.8, 0.2, 900, 11)),
  s('clap-wide', 'Wide Field Clap', () => clap(0.16, 1400, 12)),
  s('clap-tight', 'Tight Beam Clap', () => clap(0.08, 1800, 13)),
  s('clap-air', 'Airlock Clap', () => clap(0.22, 1100, 14)),
  s('hat-c1', 'Crisp Cell Hat', () => hat(0.03, 7000, 15)),
  s('hat-c2', 'Glass Tick Hat', () => hat(0.022, 9000, 16)),
  s('hat-c3', 'Static Hat', () => hat(0.045, 6000, 17)),
  s('hat-c4', 'Needle Hat', () => hat(0.015, 10000, 18)),
  s('hat-c5', 'Dust Hat', () => hat(0.05, 5500, 19)),
  s('hat-o1', 'Open Halo Hat', () => hat(0.22, 6500, 20)),
  s('hat-o2', 'Open Sizzle Hat', () => hat(0.38, 7500, 21)),
  s('perc-blip', 'Blip Perc', () => perc(880, 0.05, 0.6, 22)),
  s('perc-tom', 'Rim Tom', () => perc(180, 0.18, 1.5, 23)),
  s('perc-wood', 'Wood Cell Perc', () => perc(520, 0.04, 0.2, 24)),
  s('perc-bongo', 'Bongo Drone', () => perc(300, 0.12, 0.8, 25)),
  s('808-a', '808 Sub A1', () => sub808(33, 0.9, 0.5)),
  s('808-c', '808 Sub C2', () => sub808(36, 1.1, 0.8)),
  s('808-e', '808 Sub E1', () => sub808(28, 1.0, 0.3)),
  s('808-g', '808 Sub G1', () => sub808(31, 0.7, 1.2)),
  s('pluck-c', 'Glass Pluck C4', () => pluck(60, 0.996, 26)),
  s('pluck-e', 'Glass Pluck E4', () => pluck(64, 0.994, 27)),
  s('pluck-a', 'Warm Pluck A3', () => pluck(57, 0.998, 28)),
  s('pluck-g', 'Bright Pluck G4', () => pluck(67, 0.99, 29)),
  s('pad-c', 'Aurora Pad C3', () => saws(48, 3.2, 0.9, 900, 14)),
  s('pad-a', 'Aurora Pad A2', () => saws(45, 3.2, 1.1, 700, 18)),
  s('lead-c', 'Laser Lead C4', () => saws(60, 0.9, 0.01, 4500, 8)),
  s('lead-e', 'Laser Lead E4', () => saws(64, 0.9, 0.01, 5200, 10)),
  s('bass-a', 'Reactor Bass A1', () => saws(33, 0.7, 0.005, 500, 6)),
  s('bass-e', 'Reactor Bass E1', () => saws(28, 0.7, 0.005, 420, 6)),
  s('fx-riser', 'Hyperspace Riser', () => fxRiser(2.5, 30)),
  s('fx-zap', 'Ion Zap', () => fxZap(2400, 180, 0.25)),
  s('fx-zap2', 'Void Zap', () => fxZap(900, 90, 0.5)),
  s('fx-impact', 'Docking Impact', () => fxImpact(31)),
];
