/* The rig's effect chain, built from Web Audio nodes plus the AudioWorklet processors. One builder serves live
 * playback AND the offline export, so a file sounds like what you monitored (same graph, same delay compensation).
 *
 *   in > EQ (6 bands) > saturator > ( glue compressor | dry path + PDC delay ) > parallel mix > limiter > out
 *
 * Every device keeps the same latency whether it is on or bypassed, so toggling one never shifts timing. */

import { rackGraph, msToSamples } from './signalMap';
import { KICK_CHANNEL, type RackSettings } from './rackTypes';

export interface MeterEvent {
  device: 'comp' | 'limiter' | 'duck';
  /** gain reduction in dB (0 or negative) */
  gr: number;
}

export interface Rack {
  input: AudioNode;
  output: AudioNode;
  /** EQ band filters, for drawing the response curve */
  bands: BiquadFilterNode[];
  /** taps the signal leaving the chain, for the spectrum */
  analyser: AnalyserNode;
  latencySamples: number;
  worklet: boolean;
  update: (s: RackSettings) => void;
  onMeter: (fn: (m: MeterEvent) => void) => () => void;
  dispose: () => void;
}

const smooth = (p: AudioParam, v: number, now: number, tc = 0.02) => p.setTargetAtTime(v, now, tc);

/** tanh curve scaled to unity at full scale; `k` is the drive amount. Built once per drive value. */
export function satCurve(k: number, n = 2048): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) c[i] = Math.tanh((i / (n - 1) * 2 - 1) * k) / norm;
  return c;
}
/** Drive knob 0..100 to the tanh amount. */
export const driveAmount = (d: number) => 1 + (Math.min(100, Math.max(0, d)) / 100) * 7;
/** Level matching: unity for a body of about -9 dBFS, so more drive adds colour without just getting louder. */
export const driveTrim = (k: number) => (0.35 * Math.tanh(k)) / Math.tanh(0.35 * k);

export function buildRack(ctx: BaseAudioContext, s0: RackSettings, useWorklet: boolean): Rack {
  const fs = ctx.sampleRate;
  const now0 = ctx.currentTime;
  let s = s0;
  const listeners = new Set<(m: MeterEvent) => void>();
  const emit = (m: MeterEvent) => listeners.forEach((f) => f(m));

  const input = ctx.createGain();
  // EQ
  const bands = s.eq.bands.map((b) => {
    const f = ctx.createBiquadFilter();
    f.type = b.type;
    return f;
  });
  input.connect(bands[0]!);
  for (let i = 0; i < bands.length - 1; i++) bands[i]!.connect(bands[i + 1]!);
  const eqOut = bands[bands.length - 1]!;

  // saturator: parallel dry and a 4x-oversampled tanh stage, level-matched
  const satIn = ctx.createGain();
  eqOut.connect(satIn);
  const satDry = ctx.createGain();
  const satWet = ctx.createGain();
  const satShaper = ctx.createWaveShaper();
  satShaper.oversample = '4x';
  const satTrim = ctx.createGain();
  const satOut = ctx.createGain();
  satIn.connect(satDry).connect(satOut);
  satIn.connect(satShaper).connect(satTrim).connect(satWet).connect(satOut);
  let lastDrive = -1;

  // parallel compressor: wet path through the compressor (with lookahead), dry path with the PDC delay
  const lat = rackGraph(s, fs).latency;
  const wetGain = ctx.createGain();
  const dryGain = ctx.createGain();
  const dryDelay = ctx.createDelay(0.05);
  dryDelay.delayTime.value = lat.dryDelay / fs;
  const mixSum = ctx.createGain();
  let compNode: AudioWorkletNode | DynamicsCompressorNode;
  let limNode: AudioWorkletNode | DynamicsCompressorNode;
  if (useWorklet) {
    const c = new AudioWorkletNode(ctx, 'iw-comp', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2] });
    c.port.onmessage = (e) => e.data?.type === 'meter' && emit({ device: 'comp', gr: e.data.gr });
    compNode = c;
    const l = new AudioWorkletNode(ctx, 'iw-limit', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    l.port.onmessage = (e) => e.data?.type === 'meter' && emit({ device: 'limiter', gr: e.data.gr });
    limNode = l;
  } else {
    compNode = ctx.createDynamicsCompressor();
    limNode = ctx.createDynamicsCompressor();
  }
  satOut.connect(compNode).connect(wetGain).connect(mixSum);
  satOut.connect(dryDelay).connect(dryGain).connect(mixSum);
  mixSum.connect(limNode);
  const output = ctx.createGain();
  limNode.connect(output);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.8;
  output.connect(analyser);

  const update = (n: RackSettings) => {
    s = n;
    const now = ctx.currentTime;
    // EQ: a bypassed band is flat (or fully open for the cut filters), so there is no click
    n.eq.bands.forEach((b, i) => {
      const f = bands[i]!;
      const live = n.eq.on && b.on;
      const cut = b.type === 'highpass' || b.type === 'lowpass';
      const freq = live ? b.freq : b.type === 'highpass' ? 10 : b.type === 'lowpass' ? Math.min(ctx.sampleRate / 2 - 100, 22000) : b.freq;
      smooth(f.frequency, freq, now);
      smooth(f.Q, b.q, now);
      smooth(f.gain, cut || !live ? 0 : b.gain, now);
    });
    // saturator
    const k = driveAmount(n.sat.drive);
    if (k !== lastDrive) {
      lastDrive = k;
      satShaper.curve = satCurve(k);
      smooth(satTrim.gain, driveTrim(k), now, 0.01);
    }
    const sm = n.sat.on ? n.sat.mix / 100 : 0;
    smooth(satWet.gain, sm, now);
    smooth(satDry.gain, 1 - sm, now);
    // compressor, parallel
    const lk = rackGraph(n, fs).latency;
    smooth(dryDelay.delayTime, lk.dryDelay / fs, now, 0.005);
    const wet = n.comp.on ? n.comp.mix / 100 : 1;
    smooth(wetGain.gain, wet, now);
    smooth(dryGain.gain, n.comp.on ? 1 - wet : 0, now);
    if (compNode instanceof AudioWorkletNode) {
      compNode.port.postMessage({ type: 'set', p: { threshold: n.comp.threshold, ratio: n.comp.ratio, attack: n.comp.attack, release: n.comp.release, knee: n.comp.knee, makeup: n.comp.makeup, lookahead: n.comp.lookahead, bypass: !n.comp.on } });
    } else {
      const c = compNode as DynamicsCompressorNode;
      c.threshold.value = n.comp.on ? n.comp.threshold : 0;
      c.ratio.value = n.comp.on ? n.comp.ratio : 1;
      c.knee.value = n.comp.knee;
      c.attack.value = n.comp.attack / 1000;
      c.release.value = n.comp.release / 1000;
    }
    if (limNode instanceof AudioWorkletNode) {
      limNode.port.postMessage({ type: 'set', p: { ceiling: n.limiter.ceiling, release: n.limiter.release, lookahead: n.limiter.lookahead, bypass: !n.limiter.on } });
    } else {
      const l = limNode as DynamicsCompressorNode; // not a true brickwall: the best the plain nodes can do
      l.threshold.value = n.limiter.on ? n.limiter.ceiling : 0;
      l.knee.value = 0;
      l.ratio.value = n.limiter.on ? 20 : 1;
      l.attack.value = 0.001;
      l.release.value = n.limiter.release / 1000;
    }
  };
  update(s);
  void now0;

  return {
    input,
    output,
    bands,
    analyser,
    latencySamples: lat.total,
    worklet: useWorklet,
    update,
    onMeter: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose: () => {
      for (const n of [input, ...bands, satIn, satDry, satWet, satShaper, satTrim, satOut, compNode, wetGain, dryDelay, dryGain, mixSum, limNode, output, analyser]) {
        try {
          n.disconnect();
        } catch {
          /* already disconnected */
        }
      }
    },
  };
}

/* ---- kick-keyed ducking ------------------------------------------------------------------------------- */

export interface Ducks {
  update: (s: RackSettings) => void;
  onMeter: (fn: (m: MeterEvent) => void) => () => void;
  dispose: () => void;
}

/**
 * Routes each target channel through a compressor keyed by the kick channel (post-fader), then on to the bus.
 * The channel's reverb and echo sends are untouched, so the tails still bloom behind the pump. The ducker has
 * no lookahead and therefore no latency, which is why it needs no compensation against the other channels.
 */
export function buildDucks(ctx: BaseAudioContext, s0: RackSettings, channelGain: GainNode[], bus: AudioNode): Ducks {
  const listeners = new Set<(m: MeterEvent) => void>();
  let active: { ch: number; node: AudioWorkletNode }[] = [];
  let targets: number[] = [];

  const tearDown = () => {
    for (const a of active) {
      try {
        channelGain[a.ch]!.disconnect(a.node);
        channelGain[KICK_CHANNEL]!.disconnect(a.node);
        a.node.disconnect();
      } catch {
        /* already gone */
      }
      channelGain[a.ch]!.connect(bus);
    }
    active = [];
  };
  const build = (list: number[]) => {
    for (const ch of list) {
      const g = channelGain[ch];
      if (!g || ch === KICK_CHANNEL) continue;
      const node = new AudioWorkletNode(ctx, 'iw-comp', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2] });
      node.port.onmessage = (e) => e.data?.type === 'meter' && listeners.forEach((f) => f({ device: 'duck', gr: e.data.gr }));
      try {
        g.disconnect(bus); // only the dry path: the sends keep their own connections
      } catch {
        /* it was not connected there */
      }
      g.connect(node, 0, 0);
      channelGain[KICK_CHANNEL]!.connect(node, 0, 1);
      node.connect(bus);
      active.push({ ch, node });
    }
    targets = [...list];
  };

  const update = (s: RackSettings) => {
    const want = s.duck.targets;
    if (want.length !== targets.length || want.some((c, i) => c !== targets[i])) {
      tearDown();
      build(want);
    }
    for (const a of active) a.node.port.postMessage({ type: 'set', p: { threshold: s.duck.threshold, ratio: s.duck.ratio, attack: s.duck.attack, release: s.duck.release, knee: s.duck.knee, makeup: 0, lookahead: 0, bypass: !s.duck.on } });
  };
  update(s0);
  return {
    update,
    onMeter: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose: tearDown,
  };
}

export { msToSamples };
