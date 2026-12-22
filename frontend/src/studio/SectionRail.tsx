import { useEffect, useState } from 'react';

const SECTIONS = [
  { id: 'sp-beats', n: '01', label: 'Beats' },
  { id: 'sp-roll', n: '02', label: 'Roll' },
  { id: 'sp-space', n: '03', label: 'Space' },
  { id: 'sp-rig', n: '04', label: 'Rig' },
  { id: 'sp-record', n: '05', label: 'Record', needsEdit: true },
  { id: 'sp-mix', n: '06', label: 'Mix' },
  { id: 'sp-export', n: '07', label: 'Export' },
] as const;

/** The deck's flight plan: jump to a section, and see which one you are in. */
export function SectionRail({ showRecord }: { showRecord: boolean }) {
  const [active, setActive] = useState<string>('sp-beats');
  const items = SECTIONS.filter((s) => !('needsEdit' in s) || showRecord);

  useEffect(() => {
    const els = items.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => Boolean(e));
    if (!('IntersectionObserver' in window) || !els.length) return;
    const root = els[0]!.closest('.sp-root');
    const io = new IntersectionObserver(
      (entries) => {
        const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (seen) setActive(seen.target.id);
      },
      { root: root instanceof Element ? root : null, rootMargin: '-20% 0px -55% 0px', threshold: [0, 0.1, 0.3, 0.6] },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [showRecord]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (id: string) => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    setActive(id);
  };

  return (
    <nav className="sp-rail" aria-label="Studio sections">
      {items.map((s) => (
        <button key={s.id} type="button" className={active === s.id ? 'on' : ''} aria-current={active === s.id ? 'location' : undefined} onClick={() => go(s.id)}>
          <i aria-hidden="true">{s.n}</i>
          {s.label}
        </button>
      ))}
    </nav>
  );
}

/** Four beat lights, lit in time with the room's clock. */
export function BeatPips({ step, playing }: { step: number; playing: boolean }) {
  const beat = Math.floor(step / 4);
  return (
    <span className="sp-pips" role="img" aria-label={playing ? `Beat ${beat + 1} of 4` : 'Paused'}>
      {[0, 1, 2, 3].map((i) => (
        <i key={i} className={playing && beat === i ? 'on' : ''} />
      ))}
    </span>
  );
}
