/* The macro subtractive synth: two oscillators (saw and square, from the browser's band-limited oscillators) with
 * 3-voice unison, a resonant low-pass per voice, an amp envelope and a filter envelope, a tempo-synced LFO on the
 * cutoff, a shared tanh drive and a reverb send. Six faceplate knobs drive everything (see synthMap.ts).
 * It plays into the sum bus, so it goes through the master filter, the rack and the logger like any channel. */

import type { RackHost } from '../audio';
import { lfoHz, macroParams, midiHz, velGain, type Macros, DEFAULT_MACROS } from './synthMap';
import { satCurve } from './rack';

interface Voice {
  midi: number;
  born: number;
  oscs: OscillatorNode[];
  amp: GainNode;
  filter: BiquadFilterNode;
  sustain: number;
  release: number;
  killTimer?: number;
}

const MAX_VOICES = 10;

export class MacroSynth {
  private host: RackHost;
  private macros: Macros = { ...DEFAULT_MACROS };
  private bpm = 100;
  private voices: Voice[] = [];
  private input: GainNode;
  private shaper: WaveShaperNode;
  private out: GainNode;
  private space: GainNode;
  private lfo: OscillatorNode;
  private lfoDepth: GainNode;

  constructor(host: RackHost) {
    this.host = host;
    const c = host.ctx;
    this.input = c.createGain();
    this.shaper = c.createWaveShaper();
    this.shaper.oversample = '2x';
    this.out = c.createGain();
    this.out.gain.value = 0.5;
    this.space = c.createGain();
    this.input.connect(this.shaper).connect(this.out).connect(host.seqBus);
    this.out.connect(this.space).connect(host.reverbIn);
    this.lfo = c.createOscillator();
    this.lfo.type = 'sine';
    this.lfoDepth = c.createGain();
    this.lfoDepth.gain.value = 140; // cents of cutoff wobble
    this.lfo.connect(this.lfoDepth);
    this.lfo.start();
    this.apply();
  }

  setMacros(m: Macros) {
    this.macros = { ...m };
    this.apply();
  }
  setBpm(bpm: number) {
    if (bpm > 0 && Math.abs(bpm - this.bpm) > 0.01) {
      this.bpm = bpm;
      this.lfo.frequency.setTargetAtTime(lfoHz(bpm, 0.5), this.host.ctx.currentTime, 0.05);
    }
  }
  private apply() {
    const p = macroParams(this.macros);
    const now = this.host.ctx.currentTime;
    this.shaper.curve = satCurve(p.driveK) as Float32Array<ArrayBuffer>;
    this.space.gain.setTargetAtTime(p.spaceGain, now, 0.03);
    this.lfo.frequency.setTargetAtTime(lfoHz(this.bpm, 0.5), now, 0.05);
    for (const v of this.voices) {
      v.filter.frequency.setTargetAtTime(p.cutoffHz, now, 0.02);
      v.filter.Q.setTargetAtTime(p.q, now, 0.02);
    }
  }

  /** Start a note now, or at `when` (audio-clock seconds). `dur` makes it release by itself (used by note repeat). */
  noteOn(midi: number, vel = 100, when?: number, dur?: number) {
    const c = this.host.ctx;
    const t = Math.max(c.currentTime, when ?? c.currentTime);
    const p = macroParams(this.macros);
    this.release(midi, t, true);
    if (this.voices.length >= MAX_VOICES) this.kill(this.voices[0]!);

    const f = midiHz(midi);
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = p.q;
    this.lfoDepth.connect(filter.detune);
    const top = Math.min(18000, p.cutoffHz * Math.pow(2, p.filterOctaves));
    filter.frequency.setValueAtTime(top, t);
    filter.frequency.setTargetAtTime(p.cutoffHz, t, Math.max(0.02, p.decay * 0.35));

    const amp = c.createGain();
    const peak = velGain(vel);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime(peak, t + p.attack);
    amp.gain.setTargetAtTime(peak * p.sustain, t + p.attack, p.decay / 3);
    filter.connect(amp).connect(this.input);

    const oscs: OscillatorNode[] = [];
    for (const det of [-p.unisonCents, 0, p.unisonCents]) {
      for (const [type, level] of [['sawtooth', 1 - p.squareMix], ['square', p.squareMix * 0.7]] as const) {
        if (level <= 0.01) continue;
        const o = c.createOscillator();
        o.type = type;
        o.frequency.value = f;
        o.detune.value = det;
        const g = c.createGain();
        g.gain.value = level / 3;
        o.connect(g).connect(filter);
        o.start(t);
        oscs.push(o);
      }
    }
    const v: Voice = { midi, born: t, oscs, amp, filter, sustain: p.sustain, release: p.release };
    this.voices.push(v);
    if (dur != null) this.release(midi, t + dur);
  }

  noteOff(midi: number, when?: number) {
    this.release(midi, when ?? this.host.ctx.currentTime);
  }

  private release(midi: number, t: number, quick = false) {
    for (const v of this.voices.filter((x) => x.midi === midi && x.killTimer == null)) {
      const rel = quick ? 0.02 : v.release;
      v.amp.gain.cancelScheduledValues(t);
      v.amp.gain.setTargetAtTime(0.0001, t, rel / 4);
      const end = t + rel * 1.6 + 0.05;
      for (const o of v.oscs) o.stop(end);
      v.killTimer = window.setTimeout(() => this.kill(v), (end - this.host.ctx.currentTime) * 1000 + 50);
    }
  }

  private kill(v: Voice) {
    if (v.killTimer) clearTimeout(v.killTimer);
    v.killTimer = -1;
    try {
      this.lfoDepth.disconnect(v.filter.detune);
    } catch {
      /* gone */
    }
    for (const o of v.oscs) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        /* already stopped */
      }
    }
    try {
      v.filter.disconnect();
      v.amp.disconnect();
    } catch {
      /* gone */
    }
    this.voices = this.voices.filter((x) => x !== v);
  }

  allOff() {
    for (const v of [...this.voices]) this.kill(v);
  }

  dispose() {
    this.allOff();
    this.lfo.stop();
    for (const n of [this.input, this.shaper, this.out, this.space, this.lfo, this.lfoDepth]) {
      try {
        n.disconnect();
      } catch {
        /* gone */
      }
    }
  }
}
