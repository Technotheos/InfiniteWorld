import { useEffect, useRef, useState } from 'react';
import { GrMeter, HudSlider, HudSwitch, fmtDb, fmtHz } from './Hud';
import { getLive, meters, onMeters, type RigLive } from './live';
import { DUCKABLE, getRack, onRack, setRack, type RackSettings } from './rackTypes';
import { rackGraph } from './signalMap';
import { samplesToMs } from './tempo';
import { TRACKS } from '../audio';
import { MELODIC_TRACKS } from '../theory';

const chName = (c: number) => (c < TRACKS.length ? TRACKS[c]!.label : MELODIC_TRACKS[c - TRACKS.length]?.label ?? `Ch ${c + 1}`);
const BAND_NAMES = ['High-pass', 'Low shelf', 'Bell 1', 'Bell 2', 'High shelf', 'Low-pass'];

export function useRackSettings(): RackSettings {
  const [s, setS] = useState(getRack);
  useEffect(() => onRack(setS), []);
  return s;
}

function useMeters() {
  const [, tick] = useState(0);
  useEffect(() => {
    let raf = 0;
    const off = onMeters(() => {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; tick((n) => n + 1); });
    });
    return () => { off(); cancelAnimationFrame(raf); };
  }, []);
  return meters;
}

/** FFT of the rack output behind the EQ's own response curve. */
function Spectrum({ live, s, animate }: { live: RigLive; s: RackSettings; animate: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sRef = useRef(s);
  sRef.current = s;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;
    const an = live.rack.analyser;
    const bins = new Float32Array(an.frequencyBinCount);
    const N = 160;
    const freqs = Float32Array.from({ length: N }, (_, i) => 20 * Math.pow(1000, i / (N - 1)));
    const mag = new Float32Array(N);
    const ph = new Float32Array(N);
    const tmp = new Float32Array(N);
    const nyq = live.host.ctx.sampleRate / 2;
    let raf = 0;
    let last = 0;
    const css = getComputedStyle(cv);
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < (animate ? 30 : 250)) return;
      last = t;
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (cv.width !== w * devicePixelRatio) { cv.width = w * devicePixelRatio; cv.height = h * devicePixelRatio; }
      g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      g.clearRect(0, 0, w, h);
      const x = (f: number) => (Math.log(f / 20) / Math.log(1000)) * w;
      // grid
      g.strokeStyle = css.getPropertyValue('--dw-grid') || 'rgba(120,220,255,.12)';
      g.lineWidth = 1;
      g.beginPath();
      for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { g.moveTo(x(f), 0); g.lineTo(x(f), h); }
      for (const d of [-12, -6, 0, 6, 12]) { const y = h / 2 - (d / 18) * (h / 2); g.moveTo(0, y); g.lineTo(w, y); }
      g.stroke();
      // spectrum
      an.getFloatFrequencyData(bins);
      g.beginPath();
      g.moveTo(0, h);
      for (let i = 0; i < N; i++) {
        const bin = Math.min(bins.length - 1, Math.round((freqs[i]! / nyq) * bins.length));
        const db = Math.max(-100, bins[bin] ?? -100);
        g.lineTo(x(freqs[i]!), h - ((db + 100) / 100) * h);
      }
      g.lineTo(w, h);
      g.closePath();
      g.fillStyle = 'rgba(56,225,255,.16)';
      g.fill();
      g.strokeStyle = 'rgba(56,225,255,.7)';
      g.stroke();
      // the EQ's combined response, from the real filter nodes
      tmp.fill(1);
      live.rack.bands.forEach((b) => {
        b.getFrequencyResponse(freqs, mag, ph);
        for (let i = 0; i < N; i++) tmp[i] = tmp[i]! * mag[i]!;
      });
      g.beginPath();
      for (let i = 0; i < N; i++) {
        const d = Math.max(-18, Math.min(18, 20 * Math.log10(Math.max(1e-4, tmp[i]!))));
        const y = h / 2 - (d / 18) * (h / 2);
        i ? g.lineTo(x(freqs[i]!), y) : g.moveTo(x(freqs[i]!), y);
      }
      g.strokeStyle = '#ff4fd8';
      g.lineWidth = 2;
      g.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [live, animate]);
  return <canvas ref={ref} className="dw-spectrum" role="img" aria-label="Spectrum of the master with the EQ curve over it" />;
}

export function RackPanel({ boarded, animate, bpm }: { boarded: boolean; animate: boolean; bpm: number }) {
  const s = useRackSettings();
  const m = useMeters();
  const live = getLive();
  void bpm;
  const upd = (f: (r: RackSettings) => RackSettings) => setRack(f);
  const fs = live?.host.ctx.sampleRate ?? 48000;
  const lat = rackGraph(s, fs).latency;
  const wl = live?.worklet ?? true;

  return (
    <div className="dw-rack">
      {!boarded && <p className="dw-note">Press <b>Board the deck</b> to power the rack. Sound starts only after a click.</p>}
      {boarded && !live && <p className="dw-note">Powering up the rack...</p>}
      {live && !live.worklet && <p className="dw-note warn">This browser cannot run AudioWorklets, so the compressor and limiter fall back to the basic built-in nodes (no sidechain ducking and no true brickwall).</p>}

      <div className="dw-rack-top">
        <HudSwitch on={s.on} onChange={(v) => upd((r) => ({ ...r, on: v }))} label="Rack on or bypassed">{s.on ? 'RACK ONLINE' : 'RACK BYPASSED'}</HudSwitch>
        <span className="dw-readout" title="Delay the rack adds to the master. It is the same whether devices are on or off, so toggling never shifts timing.">
          LATENCY <b>{samplesToMs(lat.total, fs).toFixed(1)} ms</b> <small>({lat.total} smp)</small>
        </span>
        <span className="dw-note-inline">Yours alone: this chain shapes what you hear and what you export, not the room's mix.</span>
      </div>

      {/* EQ */}
      <section className="dw-dev" aria-label="Equaliser">
        <header><h3>EQ <small>6-band</small></h3><HudSwitch on={s.eq.on} onChange={(v) => upd((r) => ({ ...r, eq: { ...r.eq, on: v } }))} label="Equaliser on" /></header>
        {live ? <Spectrum live={live} s={s} animate={animate} /> : <div className="dw-spectrum placeholder" />}
        <div className="dw-eq-bands">
          {s.eq.bands.map((b, i) => {
            const cut = b.type === 'highpass' || b.type === 'lowpass';
            const set = (p: Partial<typeof b>) => upd((r) => ({ ...r, eq: { ...r.eq, bands: r.eq.bands.map((x, j) => (j === i ? { ...x, ...p } : x)) } }));
            return (
              <div key={i} className={`dw-band${b.on ? '' : ' off'}`}>
                <button type="button" role="switch" aria-checked={b.on} className="dw-band-h" onClick={() => set({ on: !b.on })}>{BAND_NAMES[i]}</button>
                <HudSlider label="Freq" value={b.freq} min={20} max={20000} step={1} fmt={(v) => `${fmtHz(v)}Hz`} onChange={(v) => set({ freq: v })} />
                {!cut && <HudSlider label="Gain" value={b.gain} min={-18} max={18} step={0.5} fmt={fmtDb} onChange={(v) => set({ gain: v })} />}
                <HudSlider label="Q" value={b.q} min={0.2} max={12} step={0.1} onChange={(v) => set({ q: v })} />
              </div>
            );
          })}
        </div>
      </section>

      <div className="dw-dev-grid">
        <section className="dw-dev" aria-label="Saturator">
          <header><h3>Saturator <small>tanh · 4× oversampled</small></h3><HudSwitch on={s.sat.on} onChange={(v) => upd((r) => ({ ...r, sat: { ...r.sat, on: v } }))} label="Saturator on" /></header>
          <HudSlider label="Drive" value={s.sat.drive} min={0} max={100} unit="%" onChange={(v) => upd((r) => ({ ...r, sat: { ...r.sat, drive: v } }))} hint="More drive adds colour; the level is matched so it does not just get louder." />
          <HudSlider label="Mix" value={s.sat.mix} min={0} max={100} unit="%" onChange={(v) => upd((r) => ({ ...r, sat: { ...r.sat, mix: v } }))} />
        </section>

        <section className="dw-dev" aria-label="Glue compressor">
          <header><h3>Glue comp <small>parallel · lookahead</small></h3><HudSwitch on={s.comp.on} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, on: v } }))} label="Glue compressor on" /></header>
          <GrMeter gr={m.comp} label="GR" />
          <HudSlider label="Threshold" value={s.comp.threshold} min={-60} max={0} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, threshold: v } }))} />
          <HudSlider label="Ratio" value={s.comp.ratio} min={1} max={20} step={0.1} fmt={(v) => `${v.toFixed(1)}:1`} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, ratio: v } }))} />
          <HudSlider label="Attack" value={s.comp.attack} min={0.1} max={200} step={0.1} fmt={(v) => `${v.toFixed(1)} ms`} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, attack: v } }))} />
          <HudSlider label="Release" value={s.comp.release} min={10} max={1500} step={5} fmt={(v) => `${Math.round(v)} ms`} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, release: v } }))} />
          <HudSlider label="Knee" value={s.comp.knee} min={0} max={24} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, knee: v } }))} />
          <HudSlider label="Makeup" value={s.comp.makeup} min={0} max={18} step={0.5} fmt={(v) => `+${v.toFixed(1)} dB`} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, makeup: v } }))} />
          <HudSlider label="Dry / wet" value={s.comp.mix} min={0} max={100} unit="%" onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, mix: v } }))} hint="Below 100 the uncompressed signal is blended back in (parallel compression)." />
          <HudSlider label="Lookahead" value={s.comp.lookahead} min={0} max={10} step={0.5} fmt={(v) => `${v.toFixed(1)} ms`} onChange={(v) => upd((r) => ({ ...r, comp: { ...r.comp, lookahead: v } }))} hint="Lets the gain drop before a peak arrives. The dry path is delayed by the same amount automatically." />
          {lat.dryDelay > 0 && <p className="dw-pdc">PDC: dry path delayed <b>{lat.dryDelay} smp</b> ({samplesToMs(lat.dryDelay, fs).toFixed(2)} ms) to line up with the compressed path.</p>}
        </section>

        <section className="dw-dev" aria-label="Kick ducker">
          <header><h3>Kick duck <small>sidechain</small></h3><HudSwitch on={s.duck.on} onChange={(v) => upd((r) => ({ ...r, duck: { ...r.duck, on: v } }))} label="Kick ducker on" /></header>
          {!wl && <p className="dw-note warn">Needs AudioWorklet support.</p>}
          <GrMeter gr={m.duck} label="GR" range={24} />
          <fieldset className="dw-targets">
            <legend>Ducks these channels when the kick hits</legend>
            {DUCKABLE.map((c) => {
              const on = s.duck.targets.includes(c);
              return (
                <button key={c} type="button" role="switch" aria-checked={on} className={on ? 'on' : ''} onClick={() => upd((r) => ({ ...r, duck: { ...r.duck, targets: on ? r.duck.targets.filter((x) => x !== c) : [...r.duck.targets, c].sort((a, b) => a - b) } }))}>{chName(c)}</button>
              );
            })}
          </fieldset>
          <HudSlider label="Threshold" value={s.duck.threshold} min={-60} max={0} step={0.5} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => upd((r) => ({ ...r, duck: { ...r.duck, threshold: v } }))} />
          <HudSlider label="Depth" value={s.duck.ratio} min={1} max={20} step={0.1} fmt={(v) => `${v.toFixed(1)}:1`} onChange={(v) => upd((r) => ({ ...r, duck: { ...r.duck, ratio: v } }))} hint="Higher ratio, deeper pump." />
          <HudSlider label="Attack" value={s.duck.attack} min={0.1} max={50} step={0.1} fmt={(v) => `${v.toFixed(1)} ms`} onChange={(v) => upd((r) => ({ ...r, duck: { ...r.duck, attack: v } }))} />
          <HudSlider label="Release" value={s.duck.release} min={20} max={800} step={5} fmt={(v) => `${Math.round(v)} ms`} onChange={(v) => upd((r) => ({ ...r, duck: { ...r.duck, release: v } }))} />
          <p className="dw-note-inline">The key is the kick after its fader. Reverb and echo tails are not ducked, so they still bloom behind the pump.</p>
        </section>

        <section className="dw-dev" aria-label="Limiter">
          <header><h3>Limiter <small>lookahead brickwall</small></h3><HudSwitch on={s.limiter.on} onChange={(v) => upd((r) => ({ ...r, limiter: { ...r.limiter, on: v } }))} label="Limiter on" /></header>
          <GrMeter gr={m.limiter} label="GR" range={12} />
          <HudSlider label="Ceiling" value={s.limiter.ceiling} min={-12} max={0} step={0.1} fmt={(v) => `${v.toFixed(1)} dBFS`} onChange={(v) => upd((r) => ({ ...r, limiter: { ...r.limiter, ceiling: v } }))} hint="The sample peak never goes above this. The default leaves 1 dB for peaks between samples." />
          <HudSlider label="Release" value={s.limiter.release} min={10} max={500} step={5} fmt={(v) => `${Math.round(v)} ms`} onChange={(v) => upd((r) => ({ ...r, limiter: { ...r.limiter, release: v } }))} />
          <HudSlider label="Lookahead" value={s.limiter.lookahead} min={1} max={10} step={0.5} fmt={(v) => `${v.toFixed(1)} ms`} onChange={(v) => upd((r) => ({ ...r, limiter: { ...r.limiter, lookahead: v } }))} />
        </section>
      </div>
    </div>
  );
}
