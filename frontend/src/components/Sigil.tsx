import type { ReactNode } from 'react';
import { useMusic } from '../music/musicStore';

/**
 * Small rotating star sigil used next to the player's callsign.
 * Pass `children` (e.g. an <Avatar/>) to show a picture inside the ring
 * instead of the star.
 */
export function Sigil({ size = 80, children }: { size?: number; children?: ReactNode }) {
  const playing = useMusic().playing;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 100 100" className="absolute inset-0 iw-spin" data-sigil-spin>
        <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(233,184,114,0.45)" strokeWidth="1" strokeDasharray="2 5" />
        <circle cx="50" cy="4" r="3" fill="#e9b872" />
        {/* While music plays, a neon-blue dot rides the same ring, opposite the gold one, so the two turn as one. */}
        <circle
          cx="50" cy="96" r="3" fill="#3ea6ff"
          style={{ opacity: playing ? 1 : 0, transition: 'opacity 0.5s', filter: 'drop-shadow(0 0 3px #3ea6ff) drop-shadow(0 0 7px rgba(62,166,255,0.9))' }}
        />
      </svg>
      {children ? (
        <div className="absolute inset-0 grid place-items-center">{children}</div>
      ) : (
        <svg viewBox="0 0 100 100" className="absolute inset-0">
          <circle cx="50" cy="50" r="30" fill="none" stroke="rgba(238,233,220,0.22)" />
          <path d="M50 22 L55 45 L78 50 L55 55 L50 78 L45 55 L22 50 L45 45 Z" fill="rgba(233,184,114,0.92)" />
        </svg>
      )}
    </div>
  );
}
