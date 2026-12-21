import { useMemo } from 'react';
import { CHANNELS, TRACKS } from '../audio';
import { MELODIC_TRACKS } from '../theory';
import { getLive } from './live';
import { studioGraph } from './signalMap';
import { samplesToMs } from './tempo';
import { useRackSettings } from './RackPanel';

const names = Array.from({ length: CHANNELS }, (_, c) => (c < TRACKS.length ? TRACKS[c]!.label : MELODIC_TRACKS[c - TRACKS.length]?.label ?? `Ch ${c + 1}`));
const COL = 138;
const ROW = 62;

/** The real signal flow, drawn from the same routing graph that sets the rack's delay compensation. */
export function SignalPanel() {
  const s = useRackSettings();
  const fs = getLive()?.host.ctx.sampleRate ?? 48000;
  const m = useMemo(() => studioGraph(s, fs, names), [s, fs]);

  // collapse the eleven channels into one node for the picture
  const id = (n: string) => (/^ch\d+$/.test(n) ? 'ch' : n);
  const edges = useMemo(() => {
    // merge the eleven channel edges into one per destination, keeping the largest compensating delay
    const merged = new Map<string, { from: string; to: string; delay: number }>();
    for (const e of m.graph.allEdges()) {
      const k = `${id(e.from)}>${id(e.to)}`;
      const d = m.pdc.delay[`${e.from}>${e.to}`] ?? 0;
      const had = merged.get(k);
      merged.set(k, { from: id(e.from), to: id(e.to), delay: Math.max(had?.delay ?? 0, d) });
    }
    return [...merged.values()];
  }, [m]);
  const nodes = useMemo(() => {
    const out = new Map<string, { id: string; label: string; group: string; latency: number }>();
    for (const n of m.meta.values()) {
      const k = id(n.id);
      if (!out.has(k)) out.set(k, { id: k, label: k === 'ch' ? `Channels ×${CHANNELS}` : n.label, group: n.group, latency: n.latency });
    }
    return out;
  }, [m]);

  const depth = new Map<string, number>();
  for (const n of nodes.keys()) depth.set(n, 0);
  for (let pass = 0; pass < nodes.size; pass++) for (const e of edges) depth.set(e.to, Math.max(depth.get(e.to) ?? 0, (depth.get(e.from) ?? 0) + 1));
  const perDepth = new Map<number, string[]>();
  for (const n of nodes.keys()) perDepth.set(depth.get(n)!, [...(perDepth.get(depth.get(n)!) ?? []), n]);
  const pos = new Map<string, { x: number; y: number }>();
  const maxRows = Math.max(...[...perDepth.values()].map((a) => a.length));
  for (const [d, list] of perDepth) list.forEach((n, i) => pos.set(n, { x: 14 + d * COL, y: 16 + (i + (maxRows - list.length) / 2) * ROW }));
  const W = 28 + (Math.max(...perDepth.keys()) + 1) * COL;
  const H = 32 + maxRows * ROW;

  const dryMs = samplesToMs(m.latency.dryDelay, fs);
  return (
    <div className="dw-signal">
      <div className="dw-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Signal flow from the channels through sends, the rack and the master to the speakers. The cue bus goes straight to the speakers.">
          <defs><marker id="dw-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" /></marker></defs>
          {edges.map((e) => {
            const a = pos.get(e.from)!;
            const b = pos.get(e.to)!;
            const x1 = a.x + 112;
            const y1 = a.y + 17;
            const x2 = b.x;
            const y2 = b.y + 17;
            const d = e.delay;
            return (
              <g key={`${e.from}>${e.to}`}>
                <path className={`dw-edge${d > 0 ? ' pdc' : ''}`} d={`M${x1} ${y1}C${x1 + 20} ${y1} ${x2 - 20} ${y2} ${x2} ${y2}`} markerEnd="url(#dw-arr)" />
                {d > 0 && <text className="dw-edge-t" x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 5} textAnchor="middle">PDC +{d} smp</text>}
              </g>
            );
          })}
          {[...nodes.values()].map((n) => {
            const p = pos.get(n.id)!;
            return (
              <g key={n.id} className={`dw-node ${n.group}`} transform={`translate(${p.x} ${p.y})`}>
                <rect width="112" height="34" rx="4" />
                <text x="56" y="15" textAnchor="middle">{n.label}</text>
                {n.latency > 0 && <text className="lat" x="56" y="27" textAnchor="middle">+{samplesToMs(n.latency, fs).toFixed(1)} ms</text>}
              </g>
            );
          })}
        </svg>
      </div>
      <table className="dw-pdc-table">
        <caption>Delay compensation (PDC)</caption>
        <tbody>
          <tr><th scope="row">Glue comp lookahead</th><td>{m.latency.comp} smp · {samplesToMs(m.latency.comp, fs).toFixed(2)} ms</td></tr>
          <tr><th scope="row">Limiter lookahead</th><td>{m.latency.limiter} smp · {samplesToMs(m.latency.limiter, fs).toFixed(2)} ms</td></tr>
          <tr><th scope="row">Dry path delay (aligns parallel mix)</th><td>{m.latency.dryDelay} smp · {dryMs.toFixed(2)} ms</td></tr>
          <tr><th scope="row">Total to speakers</th><td><b>{m.pdc.total('speakers')} smp · {samplesToMs(m.pdc.total('speakers'), fs).toFixed(2)} ms</b></td></tr>
        </tbody>
      </table>
      <p className="dw-note-inline">The graph rejects any route that would make a loop, and the same delay numbers are used in your export. The cue bus (pink) has no effects and no delay, which is why auditioning is instant.</p>
    </div>
  );
}
