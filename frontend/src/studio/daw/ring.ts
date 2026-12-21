/* The audio logger's store: the last N seconds of what the master played, kept as chunks so a new block costs
 * nothing and old ones are simply dropped. It exists so a happy accident can be saved even if Record was never
 * pressed. Pure: the audio tap feeds it, the UI asks for a snapshot. */

export class AudioRing {
  readonly fs: number;
  readonly capacity: number;
  private chunks: { l: Float32Array; r: Float32Array }[] = [];
  private frames = 0;

  constructor(fs: number, seconds: number) {
    this.fs = fs;
    this.capacity = Math.floor(fs * seconds);
  }

  /** Takes ownership of the arrays: the caller must not reuse them (the worklet hands over fresh ones). */
  push(l: Float32Array, r: Float32Array) {
    this.chunks.push({ l, r });
    this.frames += l.length;
    while (this.chunks.length > 1 && this.frames - this.chunks[0]!.l.length >= this.capacity) {
      this.frames -= this.chunks.shift()!.l.length;
    }
  }

  /** Seconds currently held (up to the capacity). */
  get seconds() {
    return Math.min(this.frames, this.capacity) / this.fs;
  }

  clear() {
    this.chunks = [];
    this.frames = 0;
  }

  /** The most recent audio, up to `maxSeconds`, as two contiguous channels. */
  snapshot(maxSeconds = Infinity): [Float32Array, Float32Array] {
    const want = Math.min(this.frames, this.capacity, Math.floor(maxSeconds * this.fs));
    const l = new Float32Array(want);
    const r = new Float32Array(want);
    let at = want;
    for (let i = this.chunks.length - 1; i >= 0 && at > 0; i--) {
      const c = this.chunks[i]!;
      const take = Math.min(c.l.length, at);
      l.set(c.l.subarray(c.l.length - take), at - take);
      r.set(c.r.subarray(c.r.length - take), at - take);
      at -= take;
    }
    return [l, r];
  }
}
