import { useSyncExternalStore } from 'react';

/**
 * A page can offer the player a spot to live in. Home puts one on the profile picture's ring, so the music badge
 * grows out of the picture; every other page has none and the player uses its own corner.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

export function setMusicSlot(el: HTMLElement | null) {
  if (el === slot) return;
  slot = el;
  listeners.forEach((l) => l());
}

export const useMusicSlot = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => slot,
    () => null,
  );

/** Place this inside a `relative` box that wraps the profile picture (its ring). Renders nothing visible itself. */
export function MusicSlot() {
  return <div ref={setMusicSlot} className="pointer-events-none absolute inset-0 z-20" aria-hidden={false} />;
}
