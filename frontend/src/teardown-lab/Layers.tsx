import './layers.css';
import type { CSSProperties } from 'react';
import { LAYERS, type LayerId } from './layers';

interface Props {
  /** Distance between plates in px. 0 is a sealed object. */
  gap: number;
  /** Plate size in px. */
  size?: number;
  /** Which layers are lit (opened). Others are dim. */
  lit?: Partial<Record<LayerId, boolean>>;
  /** Show the mono labels beside the stack. */
  labels?: boolean;
  /** Animate the wires between plates. */
  flow?: boolean;
  /** Float gently. */
  float?: boolean;
  className?: string;
  /** Slow the settle/split transition (ms). */
  speed?: number;
}

function Art({ id }: { id: LayerId }) {
  if (id === 'shell') {
    return (
      <svg viewBox="0 0 100 100" className="td-plate-art" aria-hidden>
        <rect x="4" y="4" width="92" height="92" rx="9" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="11" y="11" width="78" height="78" rx="5" fill="none" stroke="currentColor" strokeWidth=".6" strokeDasharray="2 3" />
        {Array.from({ length: 12 }, (_, i) => <line key={i} x1={14 + i * 6.5} y1="4" x2={14 + i * 6.5} y2="9" stroke="currentColor" strokeWidth=".7" />)}
      </svg>
    );
  }
  if (id === 'logic') {
    return (
      <svg viewBox="0 0 100 100" className="td-plate-art" aria-hidden>
        <g fill="none" stroke="currentColor" strokeWidth="1">
          <path d="M10 22H38V40H62V22H90" /><path d="M10 50H28V68H52V50H90" /><path d="M10 80H44V90H90" /><path d="M50 10V40" /><path d="M72 40V70H90" />
        </g>
        {[[38, 22], [62, 40], [28, 50], [52, 68], [44, 80], [72, 70]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.6" fill="currentColor" />)}
      </svg>
    );
  }
  if (id === 'memory') {
    return (
      <svg viewBox="0 0 100 100" className="td-plate-art" aria-hidden>
        {Array.from({ length: 36 }, (_, i) => {
          const x = 8 + (i % 6) * 14.5;
          const y = 8 + Math.floor(i / 6) * 14.5;
          return <rect key={i} x={x} y={y} width="12" height="12" rx="1.5" fill="currentColor" opacity={[0.9, 0.25, 0.5, 0.15, 0.7, 0.35][(i * 7) % 6]} />;
        })}
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 100 100" className="td-plate-art" aria-hidden>
      <defs><radialGradient id="td-core" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="currentColor" stopOpacity="1" /><stop offset=".45" stopColor="currentColor" stopOpacity=".35" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></radialGradient></defs>
      <circle cx="50" cy="50" r="44" fill="url(#td-core)" />
      <circle cx="50" cy="50" r="16" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="50" cy="50" r="6" fill="currentColor" />
    </svg>
  );
}

/** The four layers of every specimen, as glass plates in an isometric stack. */
export function LayerStack({ gap, size = 220, lit, labels = true, flow = true, float = false, className = '', speed = 1400 }: Props) {
  const style = { '--gap': `${gap}px`, '--size': `${size}px`, '--spd': `${speed}ms` } as CSSProperties;
  const lineY = (i: number) => `calc(50% + (${i} - 1.5) * var(--gap) * 0.88)`;
  return (
    <div className={`td-stack ${float ? 'float' : ''} ${flow ? 'flow' : ''} ${className}`} style={style}>
      <div className="td-stack-3d" aria-hidden>
        {LAYERS.map((l, i) => (
          <div key={l.id} className={`td-plate ${l.id} ${lit && lit[l.id] === false ? 'dim' : ''}`} style={{ '--i': i } as CSSProperties}>
            <Art id={l.id} />
          </div>
        ))}
        {flow && [0, 1, 2].flatMap((i) => [28, 72].map((x) => (
          <i key={`${i}-${x}`} className="td-wire" style={{ '--i': i, left: `${x}%`, top: `${i % 2 ? 36 : 64}%` } as CSSProperties} />
        )))}
      </div>
      {labels && (
        <ul className="td-stack-labels" style={{ opacity: gap > 14 ? 1 : 0 }}>
          {LAYERS.map((l, i) => (
            <li key={l.id} style={{ top: lineY(i) }} className={lit && lit[l.id] === false ? 'dim' : ''}>
              <span>{l.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
