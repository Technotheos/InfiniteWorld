/* Instant audition on the cue bus. The cue bus goes straight to the speakers, so a sound is heard dry and
 * level-matched whatever the master filter, rack or compressor are doing, and never lands in your recording
 * or in the loop. Every start and stop has a 2 ms fade so there are no clicks. */

import type { RackHost } from '../audio';

const FADE = 0.002;

export class Auditioner {
  private host: RackHost;
  private cur: { src: AudioBufferSourceNode; g: GainNode } | null = null;

  constructor(host: RackHost) {
    this.host = host;
  }

  setVolume(v: number) {
    this.host.cue.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), this.host.ctx.currentTime, 0.02);
  }

  play(buffer: AudioBuffer, o: { gain: number; semitones?: number }) {
    this.stop();
    const c = this.host.ctx;
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = buffer;
    if (o.semitones) src.playbackRate.value = Math.pow(2, o.semitones / 12);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.gain, t + FADE);
    src.connect(g).connect(this.host.cue);
    src.start(t);
    src.onended = () => {
      if (this.cur?.src === src) this.cur = null;
      try {
        g.disconnect();
      } catch {
        /* gone */
      }
    };
    this.cur = { src, g };
  }

  stop() {
    if (!this.cur) return;
    const { src, g } = this.cur;
    const t = this.host.ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(0, t + FADE);
    try {
      src.stop(t + FADE + 0.001);
    } catch {
      /* already stopped */
    }
    this.cur = null;
  }
}
