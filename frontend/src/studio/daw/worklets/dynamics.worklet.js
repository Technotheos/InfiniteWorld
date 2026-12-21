/* Real-time DSP for the rig, running on the audio thread (an AudioWorklet).
 *
 * The maths lives in plain classes with no allocation inside process(), so Node can test the very code that
 * runs in the browser. The processors at the bottom only adapt the Web Audio calling convention to them.
 * The only talking to the main thread is by messages: parameters come in, meter values and captured audio go out. */

const dbOf = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const linOf = (d) => Math.pow(10, d / 20);

/**
 * Feed-forward compressor with a soft knee, separate attack and release, a sidechain key and optional lookahead.
 * Gain reduction is smoothed in dB. The signal is delayed by the lookahead so the gain is ready when the peak
 * arrives; the delay is the node's reported latency.
 */
export class Compressor {
  constructor(fs, maxLookMs = 10) {
    this.fs = fs;
    this.size = Math.ceil((maxLookMs / 1000) * fs) + 1;
    this.dl = new Float32Array(this.size);
    this.dr = new Float32Array(this.size);
    this.pos = 0;
    this.env = 0; // gain reduction in dB, 0 or below
    this.lastMin = 0;
    this.set({});
  }
  set(p) {
    const q = { threshold: -18, ratio: 3, attack: 10, release: 120, knee: 6, makeup: 0, lookahead: 0, bypass: false, ...(this.p || {}), ...p };
    this.p = q;
    const look = Math.min(this.size - 1, Math.round((q.lookahead / 1000) * this.fs));
    if (look !== this.look) {
      this.look = look;
      this.dl.fill(0);
      this.dr.fill(0);
    }
    this.att = Math.exp(-1 / Math.max(1, (q.attack / 1000) * this.fs));
    this.rel = Math.exp(-1 / Math.max(1, (q.release / 1000) * this.fs));
  }
  get latency() {
    return this.look;
  }
  /** Static curve: output level for an input level, both in dB. */
  static curve(level, T, R, W) {
    const over = level - T;
    if (2 * over < -W) return level;
    if (2 * Math.abs(over) <= W) return level + ((1 / R - 1) * (over + W / 2) ** 2) / (2 * W);
    return T + over / R;
  }
  process(inL, inR, keyL, keyR, outL, outR, n) {
    const { threshold: T, ratio: R, knee: W, makeup, bypass } = this.p;
    const look = this.look;
    let minEnv = 0;
    for (let i = 0; i < n; i++) {
      this.dl[this.pos] = inL[i];
      this.dr[this.pos] = inR[i];
      const rp = (this.pos - look + this.size) % this.size;
      const lvl = dbOf(Math.max(Math.abs(keyL[i]), Math.abs(keyR[i])));
      const target = bypass ? 0 : Compressor.curve(lvl, T, R, W) - lvl;
      const c = target < this.env ? this.att : this.rel;
      this.env = target + c * (this.env - target);
      if (this.env < minEnv) minEnv = this.env;
      const g = linOf(bypass ? 0 : this.env + makeup);
      outL[i] = this.dl[rp] * g;
      outR[i] = this.dr[rp] * g;
      this.pos = (this.pos + 1) % this.size;
    }
    this.lastMin = minEnv;
    return minEnv;
  }
}

/**
 * Lookahead brickwall limiter. A sliding minimum of the gain each sample needs, over the lookahead window, is
 * smoothed by a moving average of the same length, so the gain is already down when a peak arrives and never
 * overshoots. Release is a one-pole recovery. This guarantees the SAMPLE peak never exceeds the ceiling; it does not
 * oversample, so inter-sample peaks are why the default ceiling is -1 dBFS rather than 0.
 */
export class Limiter {
  constructor(fs, maxLookMs = 10) {
    this.fs = fs;
    this.maxW = Math.ceil((maxLookMs / 1000) * fs) + 2;
    this.dl = new Float32Array(this.maxW);
    this.dr = new Float32Array(this.maxW);
    this.dqIdx = new Int32Array(this.maxW);
    this.dqVal = new Float32Array(this.maxW);
    this.mw = new Float32Array(this.maxW);
    this.set({});
  }
  reset() {
    this.dl.fill(0);
    this.dr.fill(0);
    this.mw.fill(1);
    this.sum = this.W;
    this.head = 0;
    this.tail = 0;
    this.count = 0;
    this.idx = 0;
    this.wpos = 0;
    this.pos = 0;
    this.r = 1;
    this.lastMin = 1;
  }
  set(p) {
    const q = { ceiling: -1, release: 80, lookahead: 5, bypass: false, ...(this.p || {}), ...p };
    this.p = q;
    const look = Math.max(1, Math.min(this.maxW - 2, Math.round((q.lookahead / 1000) * this.fs)));
    if (look !== this.look) {
      this.look = look;
      this.W = look + 1;
      this.reset();
    }
    this.relStep = 1 - Math.exp(-1 / Math.max(1, (q.release / 1000) * this.fs));
  }
  get latency() {
    return this.look;
  }
  process(inL, inR, outL, outR, n) {
    const ceil = linOf(this.p.ceiling);
    const W = this.W;
    const look = this.look;
    let minG = 1;
    for (let i = 0; i < n; i++) {
      this.dl[this.pos] = inL[i];
      this.dr[this.pos] = inR[i];
      const peak = Math.max(Math.abs(inL[i]), Math.abs(inR[i]));
      const need = this.p.bypass || peak <= ceil ? 1 : ceil / peak;
      // sliding minimum over the last W values (monotonic queue stored in a ring)
      while (this.count > 0 && this.dqVal[(this.tail - 1 + this.maxW) % this.maxW] >= need) {
        this.tail = (this.tail - 1 + this.maxW) % this.maxW;
        this.count--;
      }
      this.dqIdx[this.tail] = this.idx;
      this.dqVal[this.tail] = need;
      this.tail = (this.tail + 1) % this.maxW;
      this.count++;
      while (this.dqIdx[this.head] <= this.idx - W) {
        this.head = (this.head + 1) % this.maxW;
        this.count--;
      }
      const m = this.dqVal[this.head];
      // moving average of that minimum
      this.sum += m - this.mw[this.wpos];
      this.mw[this.wpos] = m;
      this.wpos = (this.wpos + 1) % W;
      const avg = this.sum / W;
      this.r = avg < this.r ? avg : this.r + (avg - this.r) * this.relStep;
      if (this.r < minG) minG = this.r;
      const rp = (this.pos - look + this.maxW) % this.maxW;
      outL[i] = this.dl[rp] * this.r;
      outR[i] = this.dr[rp] * this.r;
      this.pos = (this.pos + 1) % this.maxW;
      this.idx++;
    }
    this.lastMin = minG;
    return minG;
  }
}

/** Collects stereo blocks into larger chunks so the main thread is messaged ~10 times a second, not 375. */
export class Grabber {
  constructor(chunk = 4096) {
    this.chunk = chunk;
    this.l = new Float32Array(chunk);
    this.r = new Float32Array(chunk);
    this.n = 0;
  }
  /** Returns a full chunk {l, r} when one is ready, else null. */
  push(inL, inR, count) {
    let ready = null;
    for (let i = 0; i < count; i++) {
      this.l[this.n] = inL[i];
      this.r[this.n] = inR[i];
      if (++this.n === this.chunk) {
        ready = { l: this.l, r: this.r };
        this.l = new Float32Array(this.chunk);
        this.r = new Float32Array(this.chunk);
        this.n = 0;
      }
    }
    return ready;
  }
}

/* ---- Web Audio adapters (only run inside an AudioWorkletGlobalScope) ------------------------------- */

const ZERO = new Float32Array(128);
const chan = (bus, c) => (bus && bus.length ? bus[Math.min(c, bus.length - 1)] : ZERO);

if (typeof registerProcessor === 'function') {
  class CompProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.dsp = new Compressor(sampleRate);
      this.sinceMeter = 0;
      this.hasKey = false;
      this.port.onmessage = (e) => {
        if (e.data && e.data.type === 'set') this.dsp.set(e.data.p || {});
      };
    }
    process(inputs, outputs) {
      const out = outputs[0];
      const n = out[0].length;
      const main = inputs[0];
      const key = inputs[1];
      const keyed = key && key.length > 0;
      const mL = chan(main, 0);
      const mR = chan(main, 1);
      const kL = keyed ? chan(key, 0) : mL;
      const kR = keyed ? chan(key, 1) : mR;
      const gr = this.dsp.process(mL, mR, kL, kR, out[0], out[1] || out[0], n);
      this.sinceMeter += n;
      if (this.sinceMeter >= 2048) {
        this.sinceMeter = 0;
        this.port.postMessage({ type: 'meter', gr, latency: this.dsp.latency });
      }
      return true;
    }
  }
  class LimitProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.dsp = new Limiter(sampleRate);
      this.sinceMeter = 0;
      this.port.onmessage = (e) => {
        if (e.data && e.data.type === 'set') this.dsp.set(e.data.p || {});
      };
    }
    process(inputs, outputs) {
      const out = outputs[0];
      const n = out[0].length;
      const g = this.dsp.process(chan(inputs[0], 0), chan(inputs[0], 1), out[0], out[1] || out[0], n);
      this.sinceMeter += n;
      if (this.sinceMeter >= 2048) {
        this.sinceMeter = 0;
        this.port.postMessage({ type: 'meter', gr: dbOf(g), latency: this.dsp.latency });
      }
      return true;
    }
  }
  class GrabProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.g = new Grabber(4096);
    }
    process(inputs) {
      const n = (inputs[0] && inputs[0][0] ? inputs[0][0].length : 128);
      const full = this.g.push(chan(inputs[0], 0), chan(inputs[0], 1), n);
      if (full) this.port.postMessage({ type: 'chunk', l: full.l, r: full.r }, [full.l.buffer, full.r.buffer]);
      return true;
    }
  }
  registerProcessor('iw-comp', CompProcessor);
  registerProcessor('iw-limit', LimitProcessor);
  registerProcessor('iw-grab', GrabProcessor);
}
