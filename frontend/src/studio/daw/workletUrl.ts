// Vite turns this into a real file served from our own origin, which the production Content-Security-Policy
// (script-src 'self') allows. A blob: or data: URL would be refused there.
import url from './worklets/dynamics.worklet.js?worker&url';

const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>();

/** Loads the rig's audio-thread processors into a context. Resolves false (never throws) when worklets are unavailable. */
export function ensureWorklet(ctx: BaseAudioContext): Promise<boolean> {
  let p = loaded.get(ctx);
  if (!p) {
    p = ctx.audioWorklet ? ctx.audioWorklet.addModule(url).then(() => true, () => false) : Promise.resolve(false);
    loaded.set(ctx, p);
  }
  return p;
}
