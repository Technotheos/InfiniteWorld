// Tests for src/studio/loudness.ts.  Run:  node --experimental-strip-types --import ./scripts/ts-register.mjs scripts/loudness-test.mjs
import assert from 'node:assert/strict';
import * as L from '../src/studio/loudness.ts';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const FS = 48000;
const sine = (hz, amp, secs, fs = FS) => Float32Array.from({ length: Math.round(secs * fs) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / fs));

ok('BS.1770 reference: a full-scale 997 Hz sine in both channels reads about 0 LUFS', () => {
  const x = sine(997, 1, 10);
  assert.ok(Math.abs(L.integratedLoudness([x, x], FS) - 0) < 0.15, String(L.integratedLoudness([x, x], FS)));
});
ok('one channel only reads 3 LU lower', () => {
  const x = sine(997, 1, 10);
  const both = L.integratedLoudness([x, x], FS);
  const one = L.integratedLoudness([x, new Float32Array(x.length)], FS);
  assert.ok(Math.abs(both - one - 3.01) < 0.05, `${both} ${one}`);
});
ok('halving the amplitude lowers loudness by 6.02 LU', () => {
  const a = L.integratedLoudness([sine(997, 0.5, 10), sine(997, 0.5, 10)], FS);
  const b = L.integratedLoudness([sine(997, 0.25, 10), sine(997, 0.25, 10)], FS);
  assert.ok(Math.abs(a - b - 6.02) < 0.05);
});
ok('works at 44.1 kHz too', () => {
  const x = sine(997, 1, 10, 44100);
  assert.ok(Math.abs(L.integratedLoudness([x, x], 44100)) < 0.15);
});
ok('K-weighting makes low bass count for less than the same-level midrange', () => {
  assert.ok(L.integratedLoudness([sine(40, 0.5, 10), sine(40, 0.5, 10)], FS) < L.integratedLoudness([sine(1000, 0.5, 10), sine(1000, 0.5, 10)], FS) - 1);
});
ok('the gates ignore long silence, so a short loud part is not diluted', () => {
  const loud = sine(997, 0.5, 4);
  const padded = new Float32Array(FS * 20); padded.set(loud, 0);
  assert.ok(Math.abs(L.integratedLoudness([loud, loud], FS) - L.integratedLoudness([padded, padded], FS)) < 0.2);
});
ok('silence and too-short audio give -Infinity, not a crash', () => {
  assert.equal(L.integratedLoudness([new Float32Array(FS * 2)], FS), -Infinity);
  assert.equal(L.integratedLoudness([new Float32Array(100)], FS), -Infinity);
});
ok('measure counts clipped samples and the longest run', () => {
  const x = new Float32Array(1000).fill(0.2);
  x.fill(1, 10, 15); x[100] = -1;
  const m = L.measure([x], FS);
  assert.equal(m.clipped, 6); assert.equal(m.longestClip, 5); assert.ok(Math.abs(m.peakDb) < 1e-9);
});
ok('verdicts: clean, clipping, silent', () => {
  assert.equal(L.verdicts({ lufs: -14, peakDb: -3, clipped: 0, longestClip: 0, silent: false })[0].level, 'ok');
  assert.equal(L.verdicts({ lufs: -9, peakDb: 0, clipped: 40, longestClip: 8, silent: false })[0].level, 'bad');
  assert.equal(L.verdicts({ lufs: -9, peakDb: 0, clipped: 1, longestClip: 1, silent: false })[0].level, 'warn');
  assert.equal(L.verdicts({ lufs: -Infinity, peakDb: -Infinity, clipped: 0, longestClip: 0, silent: true })[0].level, 'bad');
});
ok('gainForTarget raises to the target when the ceiling allows, and stops at the ceiling when not', () => {
  const quiet = { lufs: -20, peakDb: -12, clipped: 0, longestClip: 0, silent: false };
  const g = L.gainForTarget(quiet, -14);
  assert.ok(g.reached && Math.abs(20 * Math.log10(g.gain) - 6) < 1e-9);
  const peaky = { lufs: -20, peakDb: -3, clipped: 0, longestClip: 0, silent: false };
  const h = L.gainForTarget(peaky, -14);
  assert.ok(!h.reached && Math.abs(20 * Math.log10(h.gain) - 2) < 1e-9); // only 2 dB of room to -1 dBFS
});
console.log(`\n${n} loudness tests passed`);
