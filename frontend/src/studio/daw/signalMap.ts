/* The studio's signal flow as a routing graph. The SAME description produces the delay compensation that the
 * rack applies to its parallel path and the picture the Signal panel draws, so what you read is what is wired. */

import { RouteGraph, type PdcResult } from './graph';
import { CHANNELS } from '../audio';
import type { RackSettings } from './rackTypes';

export const msToSamples = (ms: number, fs: number) => Math.round((ms / 1000) * fs);

export interface RackLatency {
  comp: number;
  limiter: number;
  /** compensating delay on the dry side of the parallel compressor */
  dryDelay: number;
  total: number;
}

/** Latency is constant whether a device is on or bypassed, so switching one never shifts the timing or clicks. */
export function rackGraph(s: RackSettings, fs: number): { graph: RouteGraph; pdc: PdcResult; latency: RackLatency } {
  const comp = msToSamples(s.comp.lookahead, fs);
  const lim = msToSamples(s.limiter.lookahead, fs);
  const g = new RouteGraph()
    .addNode({ id: 'in', latency: 0, label: 'In' })
    .addNode({ id: 'eq', latency: 0, label: 'EQ' })
    .addNode({ id: 'sat', latency: 0, label: 'Saturator' })
    .addNode({ id: 'comp', latency: comp, label: 'Glue comp' })
    .addNode({ id: 'dry', latency: 0, label: 'Dry path' })
    .addNode({ id: 'mix', latency: 0, label: 'Parallel mix' })
    .addNode({ id: 'limiter', latency: lim, label: 'Limiter' })
    .addNode({ id: 'out', latency: 0, label: 'Out' });
  g.addEdge('in', 'eq').addEdge('eq', 'sat').addEdge('sat', 'comp').addEdge('sat', 'dry').addEdge('comp', 'mix').addEdge('dry', 'mix').addEdge('mix', 'limiter').addEdge('limiter', 'out');
  const pdc = g.pdc();
  return { graph: g, pdc, latency: { comp, limiter: lim, dryDelay: pdc.delay['dry>mix'] ?? 0, total: pdc.total('out') } };
}

export interface MapNode {
  id: string;
  label: string;
  group: 'source' | 'bus' | 'return' | 'rack' | 'master' | 'cue';
  latency: number;
}

/** The whole mixer: 11 channels, the two shared returns, the master filter, the rack, the master and the cue bus. */
export function studioGraph(s: RackSettings, fs: number, channelNames: string[]) {
  const rack = rackGraph(s, fs);
  const g = new RouteGraph();
  const meta = new Map<string, MapNode>();
  const add = (n: MapNode) => {
    g.addNode({ id: n.id, latency: n.latency, label: n.label });
    meta.set(n.id, n);
  };
  for (let c = 0; c < CHANNELS; c++) add({ id: `ch${c}`, label: channelNames[c] ?? `Ch ${c + 1}`, group: 'source', latency: 0 });
  add({ id: 'reverb', label: 'Reverb return', group: 'return', latency: 0 });
  add({ id: 'echo', label: 'Echo return', group: 'return', latency: 0 });
  add({ id: 'seq', label: 'Sum bus', group: 'bus', latency: 0 });
  add({ id: 'filter', label: 'Master filter', group: 'bus', latency: 0 });
  add({ id: 'eq', label: 'EQ', group: 'rack', latency: 0 });
  add({ id: 'sat', label: 'Saturator', group: 'rack', latency: 0 });
  add({ id: 'comp', label: 'Glue comp', group: 'rack', latency: rack.latency.comp });
  add({ id: 'dry', label: 'Dry (PDC)', group: 'rack', latency: 0 });
  add({ id: 'mix', label: 'Mix', group: 'rack', latency: 0 });
  add({ id: 'limiter', label: 'Limiter', group: 'rack', latency: rack.latency.limiter });
  add({ id: 'bus', label: 'Master comp', group: 'master', latency: 0 });
  add({ id: 'master', label: 'Master out', group: 'master', latency: 0 });
  add({ id: 'cue', label: 'Cue (no FX)', group: 'cue', latency: 0 });
  add({ id: 'speakers', label: 'Speakers', group: 'master', latency: 0 });
  for (let c = 0; c < CHANNELS; c++) {
    g.addEdge(`ch${c}`, 'seq');
    g.addEdge(`ch${c}`, 'reverb');
    g.addEdge(`ch${c}`, 'echo');
  }
  g.addEdge('reverb', 'seq').addEdge('echo', 'seq').addEdge('seq', 'filter').addEdge('filter', 'eq').addEdge('eq', 'sat').addEdge('sat', 'comp').addEdge('sat', 'dry').addEdge('comp', 'mix').addEdge('dry', 'mix').addEdge('mix', 'limiter').addEdge('limiter', 'bus').addEdge('bus', 'master').addEdge('master', 'speakers').addEdge('cue', 'speakers');
  return { graph: g, pdc: g.pdc(), meta, latency: rack.latency };
}
