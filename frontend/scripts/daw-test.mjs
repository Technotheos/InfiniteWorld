// Tests for src/studio/daw (clock maths, routing graph and PDC, sound analysis).
// Run:  node --experimental-strip-types --import ./scripts/ts-register.mjs scripts/daw-test.mjs
import assert from 'node:assert/strict';
import * as T from '../src/studio/daw/tempo.ts';
import * as G from '../src/studio/daw/graph.ts';
import * as F from '../src/studio/daw/features.ts';
import * as B from '../src/studio/daw/synthBank.ts';
import * as Q from '../src/studio/daw/soundQuery.ts';
import * as M from '../src/studio/daw/synthMap.ts';
import * as P from '../src/studio/daw/prefs.ts';
import * as SS from '../src/studio/daw/soundStore.ts';
import { AudioRing } from '../src/studio/daw/ring.ts';
import * as H from '../src/studio/daw/hotswap.ts';
import * as J from '../src/studio/daw/jamKeys.ts';
import * as S from '../src/studio/daw/signalMap.ts';
import { sanitizeRack, DEFAULT_RACK } from '../src/studio/daw/rackTypes.ts';
import { Compressor, Limiter, Grabber } from '../src/studio/daw/worklets/dynamics.worklet.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const FS = 48000;

/* ---- clock ---- */
ok('120 BPM at 48 kHz and 960 PPQ is 25 samples per tick', () => assert.equal(T.samplesPerTick(120, FS), 25));
ok('960 PPQ divides every common subdivision into whole ticks', () => { for (const d of [2, 3, 4, 5, 6, 8, 12, 16, 24, 32]) assert.equal(T.PPQ % d, 0); });
ok('tick and sample convert both ways across a tempo change', () => {
  const map = [{ tick: 0, bpm: 120 }, { tick: 3840, bpm: 60 }];
  for (const tick of [0, 100, 3840, 5000, 9000]) assert.ok(Math.abs(T.sampleToTick(map, T.tickToSample(map, tick, FS), FS) - tick) < 1e-6);
  assert.equal(T.tickToSample(map, 3840, FS), 3840 * 25);
  assert.equal(T.tickToSample(map, 3840 + 960, FS), 3840 * 25 + 960 * 50);
});
ok('a block that crosses the loop end splits in two and keeps every frame', () => {
  const map = [{ tick: 0, bpm: 120 }];
  const loop = { enabled: true, startTick: 0, endTick: 3840 };
  const startFrame = 3840 * 25 - 100;
  const s = T.blockSlices(map, FS, startFrame, 128, loop);
  assert.equal(s.length, 2);
  assert.equal(s[0].frames + s[1].frames, 128);
  assert.equal(s[0].frames, 100);
  assert.equal(s[1].frameOffset, 100);
  assert.equal(s[1].tickStart, 0);
});
ok('a block inside the loop is not split, and a disabled loop never splits', () => {
  const map = [{ tick: 0, bpm: 120 }];
  assert.equal(T.blockSlices(map, FS, 1000, 128, { enabled: true, startTick: 0, endTick: 3840 }).length, 1);
  assert.equal(T.blockSlices(map, FS, 3840 * 25 - 10, 128, { enabled: false, startTick: 0, endTick: 3840 }).length, 1);
});
ok('swing delays only the off-beat 16ths, and amount 1 is a triplet feel', () => {
  assert.equal(T.swingOffsetTicks(0, 240, 1), 0);
  assert.equal(T.swingOffsetTicks(240, 240, 1), 80);
  assert.equal(T.swingOffsetTicks(480, 240, 1), 0);
  assert.equal(T.swingOffsetTicks(240, 240, 0), 0);
  assert.ok(Math.abs(T.swingAmountFromPercent(66.6667) - 1) < 0.01);
  assert.equal(T.swingAmountFromPercent(50), 0);
});
ok('humanise stays inside its bounds', () => {
  for (let i = 0; i < 200; i++) {
    const h = T.humanize(1000, 100, 10, 8);
    assert.ok(Math.abs(h.tick - 1000) <= 10 && Math.abs(h.vel - 100) <= 8);
  }
  assert.ok(T.humanize(0, 1, 10, 50).vel >= 1);
});
ok('beats to the next grid line', () => {
  assert.equal(T.beatsToNextGrid(1.0, 4), 0);
  assert.ok(Math.abs(T.beatsToNextGrid(1.1, 4) - 0.15) < 1e-9);
});

/* ---- routing graph and PDC ---- */
ok('a loop is refused when the route is made', () => {
  const g = new G.RouteGraph().addNode({ id: 'a', latency: 0 }).addNode({ id: 'b', latency: 0 }).addNode({ id: 'c', latency: 0 });
  g.addEdge('a', 'b').addEdge('b', 'c');
  assert.throws(() => g.addEdge('c', 'a'), G.CycleError);
  assert.throws(() => g.addEdge('a', 'a'), G.CycleError);
});
ok('topological order puts every source before its destination', () => {
  const g = new G.RouteGraph();
  for (const id of ['in', 'x', 'y', 'mix', 'out']) g.addNode({ id, latency: 0 });
  g.addEdge('in', 'x').addEdge('in', 'y').addEdge('x', 'mix').addEdge('y', 'mix').addEdge('mix', 'out');
  const o = g.topoSort();
  for (const e of g.allEdges()) assert.ok(o.indexOf(e.from) < o.indexOf(e.to));
});
ok('PDC delays the short path by exactly the difference', () => {
  const g = new G.RouteGraph();
  g.addNode({ id: 'in', latency: 0 }).addNode({ id: 'comp', latency: 240 }).addNode({ id: 'dry', latency: 0 }).addNode({ id: 'mix', latency: 0 }).addNode({ id: 'lim', latency: 120 }).addNode({ id: 'out', latency: 0 });
  g.addEdge('in', 'comp').addEdge('in', 'dry').addEdge('comp', 'mix').addEdge('dry', 'mix').addEdge('mix', 'lim').addEdge('lim', 'out');
  const p = g.pdc();
  assert.equal(p.delay['dry>mix'], 240);
  assert.equal(p.delay['comp>mix'], 0);
  assert.equal(p.total('out'), 360);
});
ok('PDC with no latency anywhere adds nothing', () => {
  const g = new G.RouteGraph().addNode({ id: 'a', latency: 0 }).addNode({ id: 'b', latency: 0 }).addEdge('a', 'b');
  assert.deepEqual(g.pdc().delay, { 'a>b': 0 });
});
ok('latency in ms: 2048 samples at 48 kHz is 42.67 ms', () => assert.ok(Math.abs(T.samplesToMs(2048, 48000) - 42.667) < 0.01));

/* ---- sound analysis ---- */
const sine = (f, sec) => Float32Array.from({ length: Math.floor(sec * 44100) }, (_, i) => Math.sin((2 * Math.PI * f * i) / 44100));
ok('FFT puts a sine in the right bin', () => {
  const re = Float64Array.from({ length: 1024 }, (_, i) => Math.sin((2 * Math.PI * 64 * i) / 1024));
  const im = new Float64Array(1024);
  F.fft(re, im);
  let best = 0; for (let k = 1; k < 512; k++) if (Math.hypot(re[k], im[k]) > Math.hypot(re[best], im[best])) best = k;
  assert.equal(best, 64);
});
ok('a 440 Hz tone is tonal, centred near 440 and reads as pitch class A', () => {
  const f = F.extract(sine(440, 1), 44100);
  assert.ok(f.flatness < 0.05, String(f.flatness));
  assert.ok(Math.abs(f.centroidHz - 440) < 120, String(f.centroidHz));
  assert.equal(f.pitchClass, 9);
});
ok('semitone shift to the key takes the short way round', () => {
  assert.equal(F.semitoneToKey(9, 9), 0);
  assert.equal(F.semitoneToKey(11, 0), 1);
  assert.equal(F.semitoneToKey(0, 11), -1);
  assert.equal(F.semitoneToKey(0, 7), -5);
});
ok('normalise gain never pushes the peak past -1 dBFS', () => {
  const g = F.normalizeGain(-40, -3);
  assert.ok(20 * Math.log10(g) + -3 <= -1 + 1e-9);
  assert.ok(Math.abs(20 * Math.log10(F.normalizeGain(-30, -12)) - 10) < 1e-6);
});

const prefix = (id) => id.replace('bank:', '').split('-')[0];
const expectRole = { kick: ['kick'], snare: ['snare', 'clap'], clap: ['clap', 'snare'], hat: ['hat'], '808': ['808'], perc: ['perc', 'kick', 'keys', 'pluck', '808'], pluck: ['pluck', 'keys', 'bass', 'lead'], pad: ['pad'], lead: ['lead', 'pluck', 'keys'], bass: ['bass', 'keys', 'pluck'], fx: ['fx', 'hat', 'perc', 'kick'] };
const analysed = B.BANK.map((b) => { const f = F.extract(b.make(), B.BANK_RATE); return { id: b.id, name: b.name, f, role: F.classify(f), embedding: F.embedding(f) }; });
ok('the bank is large and every sound is audible and finite', () => {
  assert.ok(B.BANK.length >= 40);
  for (const a of analysed) { assert.ok(Number.isFinite(a.f.rmsDb) && a.f.peakDb > -6 && a.f.peakDb <= 0.01, a.id + ' ' + a.f.peakDb); }
});
ok('the role guess matches the sound family for at least 85% of the bank', () => {
  let good = 0; const bad = [];
  for (const a of analysed) { const fam = prefix(a.id); if ((expectRole[fam] ?? [fam]).includes(a.role)) good++; else bad.push(`${a.name}->${a.role}`); }
  console.log('     role misses:', bad.join(', ') || 'none');
  assert.ok(good / analysed.length >= 0.85, `${good}/${analysed.length}`);
});
ok('kicks always read as kick or 808, never as hats', () => {
  for (const a of analysed.filter((x) => x.id.startsWith('bank:kick'))) assert.ok(['kick', '808'].includes(a.role), a.name + ' ' + a.role);
});
ok('embeddings have 32 finite values', () => { for (const a of analysed) { assert.equal(a.embedding.length, 32); assert.ok(a.embedding.every(Number.isFinite)); } });
ok('the most similar sounds to a kick are other kicks', () => {
  const q = analysed.find((a) => a.id === 'bank:kick-deep');
  const top = F.rankSimilar(q, analysed).slice(0, 4).map((r) => r.item.id);
  const kicks = top.filter((id) => id.startsWith('bank:kick') || id.startsWith('bank:808')).length;
  assert.ok(kicks >= 3, top.join(','));
});
ok('the most similar sounds to a hat are other hats', () => {
  const q = analysed.find((a) => a.id === 'bank:hat-c1');
  const top = F.rankSimilar(q, analysed).slice(0, 4).map((r) => r.item.id);
  assert.ok(top.filter((id) => id.startsWith('bank:hat')).length >= 3, top.join(','));
});
ok('ranking 10,000 sounds is fast', () => {
  const q = analysed[0];
  const many = Array.from({ length: 10000 }, (_, i) => ({ id: 'x' + i, embedding: Float32Array.from({ length: 32 }, () => Math.random()) }));
  const t = performance.now(); F.rankSimilar({ ...q }, many); const ms = performance.now() - t;
  assert.ok(ms < 150, ms + ' ms');
});


/* ---- audio-thread DSP ---- */
const run = (dsp, kind, L, R, key) => {
  const n = L.length, oL = new Float32Array(n), oR = new Float32Array(n);
  for (let o = 0; o < n; o += 128) {
    const e = Math.min(n, o + 128), sl = (a) => a.subarray(o, e);
    if (kind === 'comp') dsp.process(sl(L), sl(R), sl(key ?? L), sl(key ?? R), sl(oL), sl(oR), e - o);
    else dsp.process(sl(L), sl(R), sl(oL), sl(oR), e - o);
  }
  return [oL, oR];
};
const tone = (f, a, sec) => Float32Array.from({ length: Math.floor(sec * FS) }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / FS));
const peakOf = (x, from = 0) => { let m = 0; for (let i = from; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); return m; };
ok('compressor static curve: below threshold untouched, above it follows the ratio', () => {
  assert.equal(Compressor.curve(-30, -18, 4, 0), -30);
  assert.ok(Math.abs(Compressor.curve(-6, -18, 4, 0) - (-18 + 12 / 4)) < 1e-9);
});
ok('compressor reduces a loud tone by about the expected amount', () => {
  const c = new Compressor(FS); c.set({ threshold: -20, ratio: 4, attack: 1, release: 50, knee: 0, makeup: 0 });
  const x = tone(1000, 0.5, 1); // -6 dBFS peak: 14 dB over, so ~10.5 dB of reduction
  const [y] = run(c, 'comp', x, x);
  const redDb = 20 * Math.log10(peakOf(x, 30000) / peakOf(y, 30000));
  assert.ok(Math.abs(redDb - 10.5) < 1.2, String(redDb));
});
ok('compressor leaves a quiet tone alone', () => {
  const c = new Compressor(FS); c.set({ threshold: -10, ratio: 4, knee: 0 });
  const x = tone(1000, 0.1, 0.5); const [y] = run(c, 'comp', x, x);
  assert.ok(Math.abs(peakOf(y, 20000) - peakOf(x, 20000)) < 0.002);
});
ok('sidechain: a loud key ducks a quiet signal that would not trigger on its own', () => {
  const main = tone(200, 0.1, 1), key = tone(60, 0.9, 1);
  const a = new Compressor(FS); a.set({ threshold: -20, ratio: 8, attack: 1, release: 50, knee: 0 });
  const [own] = run(a, 'comp', main, main);
  const b = new Compressor(FS); b.set({ threshold: -20, ratio: 8, attack: 1, release: 50, knee: 0 });
  const [ducked] = run(b, 'comp', main, main, key);
  assert.ok(peakOf(own, 20000) > 0.099);
  assert.ok(peakOf(ducked, 20000) < 0.5 * peakOf(own, 20000), `${peakOf(ducked, 20000)} vs ${peakOf(own, 20000)}`);
});
ok('compressor latency equals its lookahead, and bypass keeps the same delay', () => {
  const c = new Compressor(FS); c.set({ lookahead: 5, bypass: true });
  assert.equal(c.latency, Math.round(0.005 * FS));
  const x = new Float32Array(2000); x[100] = 1;
  const [y] = run(c, 'comp', x, x);
  assert.ok(Math.abs(y[100 + c.latency] - 1) < 1e-6);
});
ok('limiter: no sample ever exceeds the ceiling, even on hot noise', () => {
  const l = new Limiter(FS); l.set({ ceiling: -1, lookahead: 5, release: 80 });
  const ceil = Math.pow(10, -1 / 20);
  const x = Float32Array.from({ length: FS }, (_, i) => (Math.random() * 2 - 1) * (i % 9000 < 300 ? 4 : 0.6));
  const [y, yr] = run(l, 'lim', x, x);
  assert.ok(peakOf(y) <= ceil + 1e-6 && peakOf(yr) <= ceil + 1e-6, String(peakOf(y)));
});
ok('limiter: a signal under the ceiling passes unchanged, just delayed', () => {
  const l = new Limiter(FS); l.set({ ceiling: -1, lookahead: 5 });
  const x = tone(440, 0.5, 0.5); const [y] = run(l, 'lim', x, x);
  const d = l.latency;
  for (let i = 1000; i < 5000; i++) assert.ok(Math.abs(y[i + d] - x[i]) < 1e-5);
});
ok('limiter reports its lookahead as latency, and recovers after a peak', () => {
  const l = new Limiter(FS); l.set({ ceiling: -1, lookahead: 5, release: 50 });
  assert.equal(l.latency, Math.round(0.005 * FS));
  const x = tone(440, 0.5, 1); for (let i = 5000; i < 5200; i++) x[i] = 3 * Math.sign(Math.sin(i));
  const [y] = run(l, 'lim', x, x);
  assert.ok(peakOf(y.subarray(40000)) > 0.45, 'gain recovered');
});
ok('the audio grabber hands over whole chunks', () => {
  const g = new Grabber(256); const a = new Float32Array(128).fill(0.5); let got = 0;
  for (let i = 0; i < 6; i++) if (g.push(a, a, 128)) got++;
  assert.equal(got, 3);
});

/* ---- logger ring, hot-swap, jam keys, signal map, settings ---- */
ok('ring keeps only the most recent seconds and returns them in order', () => {
  const r = new AudioRing(100, 2);
  for (let c = 0; c < 6; c++) r.push(Float32Array.from({ length: 50 }, (_, i) => c * 50 + i), Float32Array.from({ length: 50 }, (_, i) => c * 50 + i));
  assert.ok(Math.abs(r.seconds - 2) < 0.51 && r.seconds <= 2.0001 + 0.5);
  const [l] = r.snapshot(2);
  assert.equal(l.length, 200);
  assert.equal(l[l.length - 1], 299);
  for (let i = 1; i < l.length; i++) assert.equal(l[i], l[i - 1] + 1);
  assert.equal(r.snapshot(1)[0].length, 100);
});
ok('ring clear empties it', () => { const r = new AudioRing(100, 1); r.push(new Float32Array(10), new Float32Array(10)); r.clear(); assert.equal(r.snapshot()[0].length, 0); });
ok('hot-swap steps with wraparound and loads each sound immediately', () => {
  let st = H.enter(H.initial(), 0, ['a', 'b', 'c']);
  let r = H.step(st, 1); st = r.st; assert.deepEqual(r.effect, { kind: 'load', track: 0, id: 'a' });
  r = H.step(st, 1); st = r.st; assert.equal(r.effect.id, 'b');
  r = H.step(st, -1); st = r.st; r = H.step(st, -1); assert.equal(r.effect.id, 'c');
});
ok('hot-swap commit keeps the sound; revert restores the previous one', () => {
  let st = H.enter(H.initial(), 3, ['x', 'y']);
  st = H.step(st, 1).st; st = H.commit(st);
  assert.equal(st.held[3], 'x'); assert.equal(st.active, false);
  st = H.enter(st, 3, ['x', 'y']); assert.equal(st.previous, 'x');
  st = H.step(st, 1).st; assert.equal(st.held[3], 'y');
  const r = H.revert(st); assert.deepEqual(r.effect, { kind: 'restore', track: 3, id: 'x' }); assert.equal(r.st.held[3], 'x');
});
ok('hot-swap with no candidates does nothing, and the kit can be restored', () => {
  assert.equal(H.step(H.enter(H.initial(), 0, []), 1).effect.kind, 'none');
  assert.equal(H.clearTrack(H.initial(), 0).effect.id, null);
  assert.deepEqual(H.SWAPPABLE_TRACKS.sort(), [0, 1, 2, 3, 4, 7]);
});
ok('computer keys map to pitches: A is C of the chosen octave, K an octave up', () => {
  assert.equal(J.keyToPitch('KeyA', 4, null), 60);
  assert.equal(J.keyToPitch('KeyK', 4, null), 72);
  assert.equal(J.keyToPitch('KeyW', 4, null), 61);
  assert.equal(J.keyToPitch('KeyQ', 4, null), null);
});
ok('scale lock snaps every key into the room key', () => {
  const key = { root: 9, scale: 'minor', lock: true };
  const inKey = new Set([9, 11, 0, 2, 4, 5, 7]);
  for (const code of Object.keys(J.KEY_SEMITONE)) assert.ok(inKey.has(J.keyToPitch(code, 4, key) % 12), code);
  assert.equal(J.keyToPitch('KeyW', 4, { ...key, lock: false }), 61);
});
ok('note repeat waits for the next grid line', () => {
  assert.equal(J.secondsToNextRepeat(2, 120, 4), 0);
  assert.ok(Math.abs(J.secondsToNextRepeat(2.1, 120, 4) - 0.075) < 1e-9);
  assert.ok(Math.abs(J.secondsToNextRepeat(0.3, 60, 1) - 0.7) < 1e-9);
});
ok('settings from storage are clamped, and a bad blob gives the defaults', () => {
  const s = sanitizeRack({ comp: { ratio: 999, threshold: 'x' }, limiter: { ceiling: 5 }, duck: { targets: [5, 0, 99, 5] }, eq: { bands: [{ freq: -3, gain: 100 }] } });
  assert.equal(s.comp.ratio, 20); assert.equal(s.comp.threshold, DEFAULT_RACK.comp.threshold);
  assert.equal(s.limiter.ceiling, 0); assert.deepEqual(s.duck.targets, [5]);
  assert.equal(s.eq.bands[0].freq, 20); assert.equal(s.eq.bands[0].gain, 18); assert.equal(s.eq.bands.length, 6);
  assert.deepEqual(sanitizeRack('garbage'), DEFAULT_RACK);
});
ok('the studio signal map is acyclic, puts the cue bus beside the master, and reports total latency', () => {
  const m = S.studioGraph(DEFAULT_RACK, 48000, []);
  assert.equal(m.pdc.order.length, m.graph.allNodes().length);
  assert.equal(m.pdc.total('speakers'), m.latency.comp + m.latency.limiter);
  assert.equal(m.pdc.delay['dry>mix'], m.latency.comp);
  assert.ok(!m.graph.allEdges().some((e) => e.from === 'cue' && e.to !== 'speakers'));
});
ok('no compressor lookahead means no compensating delay at all', () => {
  const r = S.rackGraph({ ...DEFAULT_RACK, comp: { ...DEFAULT_RACK.comp, lookahead: 0 } }, 48000);
  assert.equal(r.latency.dryDelay, 0);
});

/* ---- sound search, roll kit, synth macros ---- */
const lib = analysed.map((a) => ({ id: a.id, name: a.name, role: a.role, tags: F.tagsFor(a.f), favorite: a.id === 'bank:kick-deep', durationMs: a.f.durationMs }));
ok('search matches words across name, role and tags, and role chips narrow it', () => {
  assert.ok(Q.filterSounds(lib, { ...Q.emptyQuery(), text: 'kick' }).length >= 6);
  assert.ok(Q.filterSounds(lib, { ...Q.emptyQuery(), roles: ['hat'] }).every((s) => s.role === 'hat'));
  assert.equal(Q.filterSounds(lib, { ...Q.emptyQuery(), favOnly: true }).length, 1);
  assert.equal(Q.filterSounds(lib, { ...Q.emptyQuery(), text: 'zzzz' }).length, 0);
  const both = Q.filterSounds(lib, { ...Q.emptyQuery(), tags: ['tonal', 'dark'] });
  assert.ok(both.every((s) => s.tags.includes('tonal') && s.tags.includes('dark')));
});
ok('roll kit fills every swappable drum track with a sound of a fitting role, no repeats', () => {
  for (let i = 0; i < 40; i++) {
    const { picks } = Q.rollKit(lib);
    assert.deepEqual(Object.keys(picks).map(Number).sort(), [0, 1, 2, 3, 4, 7]);
    assert.equal(new Set(Object.values(picks)).size, 6);
    for (const [t, id] of Object.entries(picks)) assert.ok(H.TRACK_ROLES[t].includes(lib.find((s) => s.id === id).role));
  }
});
ok('synth macros: cutoff sweeps 80 Hz to 18 kHz, env moves pluck to pad, drive and space scale', () => {
  const lo = M.macroParams({ ...M.DEFAULT_MACROS, cutoff: 0, env: 0, drive: 0, space: 0, resonance: 0 });
  const hi = M.macroParams({ ...M.DEFAULT_MACROS, cutoff: 100, env: 100, drive: 100, space: 100, resonance: 100 });
  assert.ok(Math.abs(lo.cutoffHz - 80) < 1e-6 && Math.abs(hi.cutoffHz - 18000) < 1e-6);
  assert.ok(lo.attack < 0.005 && hi.attack > 1);
  assert.ok(hi.sustain > lo.sustain && hi.release > lo.release && lo.filterOctaves > hi.filterOctaves);
  assert.equal(lo.driveK, 1); assert.equal(hi.driveK, 10);
  assert.equal(lo.spaceGain, 0); assert.ok(hi.spaceGain > 0);
  assert.ok(hi.q > lo.q);
});
ok('synth LFO sync and note maths', () => {
  assert.equal(M.lfoHz(120, 0.5), 4);
  assert.equal(M.midiHz(69), 440);
  assert.ok(M.velGain(127) === 1 && M.velGain(64) < 0.5);
});

/* ---- persistence ---- */
ok('saved prefs are clamped and a bad blob gives the defaults', () => {
  const p = P.sanitizePrefs({ tab: 'evil', macros: { shape: 999, cutoff: 'x' }, octave: 99, velocity: -5, div: '1/3', cueVol: 7, target: 5, repeat: 'yes' });
  assert.equal(p.tab, 'sounds'); assert.equal(p.macros.shape, 100); assert.equal(p.macros.cutoff, P.DEFAULT_PREFS.macros.cutoff);
  assert.equal(p.octave, 7); assert.equal(p.velocity, 10); assert.equal(p.div, '1/16'); assert.equal(p.cueVol, 1); assert.equal(p.target, 0); assert.equal(p.repeat, false);
  assert.deepEqual(P.sanitizePrefs('garbage'), P.DEFAULT_PREFS);
  assert.deepEqual(P.sanitizePrefs(P.sanitizePrefs({ tab: 'rack', octave: 3, target: 7 })), P.sanitizePrefs({ tab: 'rack', octave: 3, target: 7 }));
});
ok('held sounds keep only swappable tracks whose sound still exists', () => {
  const held = P.sanitizeHeld({ 0: 'bank:kick-deep', 1: 'import:gone', 5: 'bank:x', 3: 42, 99: 'bank:y', 7: 'x'.repeat(200) }, (id) => id.startsWith('bank:'));
  assert.deepEqual(held, { 0: 'bank:kick-deep' });
  assert.deepEqual(P.sanitizeHeld(null, () => true), {});
});
ok('room memory is capped and keeps the most recent rooms', () => {
  let rooms = {};
  for (let i = 0; i < 40; i++) rooms = P.touchRoom(rooms, 'room' + i, { 0: 'bank:a' }, i);
  assert.equal(Object.keys(rooms).length, P.MAX_ROOMS);
  assert.ok(rooms.room39 && !rooms.room0);
  rooms = P.touchRoom(rooms, 'room39', {}, 99); assert.ok(!rooms.room39);
});
ok('the save budget enforces count, bytes and seconds', () => {
  const none = []; assert.equal(SS.budgetAllows(none, { bytes: 1000, seconds: 5 }), 'ok');
  assert.equal(SS.budgetAllows(Array(SS.MAX_STORED).fill({ bytes: 1, seconds: 0.1 }), { bytes: 1, seconds: 1 }), 'count');
  assert.equal(SS.budgetAllows([{ bytes: SS.MAX_STORE_BYTES - 10, seconds: 1 }], { bytes: 100, seconds: 1 }), 'bytes');
  assert.equal(SS.budgetAllows([{ bytes: 10, seconds: SS.MAX_STORE_SECONDS - 1 }], { bytes: 10, seconds: 5 }), 'seconds');
});
ok('stored records are validated: wrong shape, id, size or length is refused', () => {
  const good = { id: 'import:0123456789abcdef', sha: 'a'.repeat(64), name: 'Kick', mime: 'audio/wav', bytes: new ArrayBuffer(100), seconds: 1.2, added: 5 };
  assert.ok(SS.validStored(good));
  for (const bad of [null, 'x', { ...good, id: 'import:../../etc' }, { ...good, id: 'bank:kick' }, { ...good, bytes: 'nope' }, { ...good, bytes: new ArrayBuffer(0) }, { ...good, bytes: new ArrayBuffer(SS.MAX_RECORD_BYTES + 1) }, { ...good, seconds: 99 }, { ...good, seconds: NaN }, { ...good, name: 5 }]) assert.equal(SS.validStored(bad), null);
  assert.equal(SS.validStored({ ...good, mime: 'text/html' }).mime, '');
  assert.equal(SS.validStored({ ...good, name: 'x'.repeat(300) }).name.length, 48);
});
console.log(`\n${n} passed`);
