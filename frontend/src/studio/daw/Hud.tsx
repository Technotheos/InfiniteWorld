import { useId, type ReactNode } from 'react';

/** A labelled slider with a live readout. A real <input type="range">, so the keyboard and screen readers work. */
export function HudSlider({ label, value, min, max, step = 1, unit = '', fmt, onChange, disabled, hint }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; fmt?: (v: number) => string; onChange: (v: number) => void; disabled?: boolean; hint?: string }) {
  const id = useId();
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className={`dw-slider${disabled ? ' off' : ''}`} title={hint}>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} style={{ ['--p' as string]: `${pct}%` }} />
      <output htmlFor={id}>{fmt ? fmt(value) : `${Math.round(value * 100) / 100}${unit}`}</output>
    </div>
  );
}

export function HudSwitch({ on, onChange, label, children }: { on: boolean; onChange: (v: boolean) => void; label: string; children?: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`dw-switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <i aria-hidden="true" />
      {children ?? (on ? 'ON' : 'OFF')}
    </button>
  );
}

/** A gain-reduction bar: 0 dB empty, `range` dB full. */
export function GrMeter({ gr, range = 18, label }: { gr: number; range?: number; label: string }) {
  const w = Math.min(100, (Math.abs(Math.min(0, gr)) / range) * 100);
  return (
    <div className="dw-gr" role="img" aria-label={`${label} gain reduction ${Math.abs(gr).toFixed(1)} dB`}>
      <span>{label}</span>
      <div><b style={{ width: `${w}%` }} /></div>
      <em>{gr < -0.05 ? gr.toFixed(1) : '0.0'} dB</em>
    </div>
  );
}

export const fmtHz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} k` : `${Math.round(v)}`);
export const fmtDb = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
