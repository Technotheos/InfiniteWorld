import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Lock } from 'lucide-react';

export interface RackCase {
  id: 'binary' | 'blockchain' | 'webapp' | 'machine';
  n: number;
  name: string;
  live: boolean;
  blurb: string;
  /** For live rooms: how far you are. */
  progress?: string;
  pct?: number;
}

export const RACK: Omit<RackCase, 'progress'>[] = [
  { id: 'binary', n: 1, name: 'BINARY', live: true, blurb: 'A sealed program in a toy machine. Disassemble it, debug it, trace it.' },
  { id: 'blockchain', n: 2, name: 'BLOCKCHAIN', live: false, blurb: 'A chain that will not tell you its rules.', pct: 62 },
  { id: 'webapp', n: 3, name: 'WEB APP', live: false, blurb: 'A service known only by what it answers.', pct: 38 },
  { id: 'machine', n: 4, name: 'MACHINE', live: false, blurb: 'A device with no manual and a lot of wires.', pct: 21 },
];

function Art({ id }: { id: RackCase['id'] }) {
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 } as const;
  if (id === 'binary') {
    return (
      <svg viewBox="0 0 120 120" className="td-case-art" aria-hidden>
        <rect x="26" y="26" width="68" height="68" rx="6" {...stroke} />
        {[0, 1, 2, 3, 4, 5].map((i) => <g key={i}><line x1={36 + i * 10} y1="18" x2={36 + i * 10} y2="26" {...stroke} /><line x1={36 + i * 10} y1="94" x2={36 + i * 10} y2="102" {...stroke} /><line x1="18" y1={36 + i * 10} x2="26" y2={36 + i * 10} {...stroke} /><line x1="94" y1={36 + i * 10} x2="102" y2={36 + i * 10} {...stroke} /></g>)}
        {['4f 52', '1a ff', '00 3c', 'e8 21'].map((t, i) => <text key={i} x="34" y={46 + i * 13} className="td-case-hex">{t}</text>)}
        <line className="td-probe-line" x1="22" x2="98" y1="30" y2="30" />
        <circle className="td-probe-dot" cx="72" cy="30" r="2.6" />
      </svg>
    );
  }
  const parts = {
    blockchain: <><rect className="td-part p1" x="14" y="44" width="26" height="32" rx="3" {...stroke} /><rect className="td-part p2" x="47" y="44" width="26" height="32" rx="3" {...stroke} /><rect className="td-part p3" x="80" y="44" width="26" height="32" rx="3" {...stroke} /><path className="td-part p4" d="M40 60H47M73 60H80" {...stroke} /></>,
    webapp: <><rect className="td-part p1" x="14" y="26" width="92" height="68" rx="4" {...stroke} /><path className="td-part p2" d="M14 42H106" {...stroke} /><circle className="td-part p3" cx="23" cy="34" r="2" {...stroke} /><rect className="td-part p4" x="28" y="52" width="64" height="8" rx="2" {...stroke} /><rect className="td-part p4" x="28" y="68" width="40" height="8" rx="2" {...stroke} /></>,
    machine: <><circle className="td-part p1" cx="48" cy="62" r="22" {...stroke} /><circle className="td-part p2" cx="48" cy="62" r="8" {...stroke} /><path className="td-part p3" d="M48 34V28M48 96V90M20 62H26M70 62H76M28 42L32 46M64 78L68 82M28 82L32 78M64 46L68 42" {...stroke} /><rect className="td-part p4" x="82" y="40" width="20" height="46" rx="3" {...stroke} /></>,
  }[id];
  return <svg viewBox="0 0 120 120" className="td-case-art assembling" aria-hidden>{parts}</svg>;
}

interface Props {
  cases: RackCase[];
  reduce: boolean;
  onOpen: (id: RackCase['id']) => void;
}

/** The specimen rack: glass cases drifting slowly round a ring. Flat and still under reduced motion. */
export function Rack({ cases, reduce, onOpen }: Props) {
  const ring = useRef<HTMLDivElement>(null);
  const paused = useRef(false);
  const angle = useRef(0);
  const [nudge, setNudge] = useState<string | null>(null);

  useEffect(() => {
    if (reduce) return;
    const root = ring.current;
    if (!root) return;
    const els = Array.from(root.querySelectorAll<HTMLElement>('[data-case]'));
    let raf = 0, last = 0;
    const place = () => {
      const R = Math.min(root.clientWidth * 0.36, 360);
      els.forEach((el, i) => {
        const a = angle.current + (i * Math.PI * 2) / els.length;
        const depth = (Math.cos(a) + 1) / 2; // 1 at the front
        const x = Math.sin(a) * R;
        el.style.transform = `translate(-50%, -50%) translateX(${x.toFixed(1)}px) translateY(${(-depth * 14).toFixed(1)}px) scale(${(0.72 + depth * 0.28).toFixed(3)})`;
        el.style.opacity = String((0.4 + depth * 0.6).toFixed(2));
        el.style.zIndex = String(Math.round(depth * 100));
        el.style.filter = depth < 0.5 ? `blur(${((0.5 - depth) * 2.2).toFixed(1)}px)` : 'none';
      });
    };
    const loop = (ts: number) => {
      const dt = Math.min(0.05, (ts - last) / 1000 || 0);
      last = ts;
      if (!paused.current && !document.hidden) angle.current += dt * 0.09; // about 70 seconds a turn
      place();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [reduce, cases.length]);

  return (
    <div
      ref={ring}
      className={`td-rack ${reduce ? 'flat' : ''}`}
      onMouseEnter={() => { paused.current = true; }}
      onMouseLeave={() => { paused.current = false; }}
      onFocus={() => { paused.current = true; }}
      onBlur={() => { paused.current = false; }}
    >
      {!reduce && <div className="td-rack-rail" aria-hidden />}
      {cases.map((c) => (
        <button
          key={c.id}
          data-case
          className={`td-case ${c.live ? 'live' : 'locked'} ${nudge === c.id ? 'nudge' : ''}`}
          style={{ '--pct': `${c.pct ?? 0}%` } as CSSProperties}
          aria-disabled={!c.live}
          aria-label={c.live ? `Specimen ${c.n}, ${c.name}. Open the case.` : `Specimen ${c.n}, ${c.name}. Being assembled, not open yet.`}
          onClick={() => {
            if (c.live) onOpen(c.id);
            else { setNudge(c.id); window.setTimeout(() => setNudge(null), 500); }
          }}
        >
          <span className="td-case-label">SPECIMEN {String(c.n).padStart(2, '0')} · {c.name}</span>
          <span className="td-case-glass">
            <Art id={c.id} />
            {!c.live && <span className="td-case-lock"><Lock size={12} /></span>}
          </span>
          <span className="td-case-blurb">{c.blurb}</span>
          {c.live ? (
            <span className="td-case-foot live">{c.progress ?? 'OPEN'} <b>▸</b></span>
          ) : (
            <span className="td-case-foot"><span className="td-assemble"><i /></span><em>BEING ASSEMBLED</em></span>
          )}
        </button>
      ))}
    </div>
  );
}
