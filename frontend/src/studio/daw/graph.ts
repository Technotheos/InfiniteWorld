/* The routing graph and plugin delay compensation (PDC). Pure: it only does arithmetic on a description of the
 * signal flow, so the same numbers drive the live rack, the offline export and the Signal panel's diagram.
 *
 *   arrival(node)   = latest moment any input reaches it, in samples
 *   exit(node)      = arrival(node) + the node's own processing latency
 *   edge delay      = arrival(dst) - exit(src), the delay line that lines a shorter path up with the longest one
 *
 * A parallel path (dry beside a lookahead compressor) therefore gets a compensating delay on the short side,
 * which is what stops comb filtering when the two are summed. */

export interface GNode {
  id: string;
  /** Latency this node adds, in samples. */
  latency: number;
  label?: string;
}

export interface GEdge {
  from: string;
  to: string;
}

export class CycleError extends Error {
  readonly from: string;
  readonly to: string;
  constructor(from: string, to: string) {
    super(`Routing ${from} into ${to} would make a loop.`);
    this.name = 'CycleError';
    this.from = from;
    this.to = to;
  }
}

export interface PdcResult {
  order: string[];
  arrival: Record<string, number>;
  exit: Record<string, number>;
  /** Compensating delay per edge, keyed "from>to". Zero entries are included. */
  delay: Record<string, number>;
  /** Latency from any source to the given sink. */
  total: (sinkId: string) => number;
}

export const edgeKey = (e: GEdge) => `${e.from}>${e.to}`;

export class RouteGraph {
  private nodes = new Map<string, GNode>();
  private out = new Map<string, string[]>();
  private edges: GEdge[] = [];

  addNode(n: GNode): this {
    this.nodes.set(n.id, { ...n });
    if (!this.out.has(n.id)) this.out.set(n.id, []);
    return this;
  }

  setLatency(id: string, samples: number) {
    const n = this.nodes.get(id);
    if (n) n.latency = Math.max(0, Math.round(samples));
  }

  node(id: string) {
    return this.nodes.get(id);
  }
  allNodes(): GNode[] {
    return [...this.nodes.values()];
  }
  allEdges(): GEdge[] {
    return [...this.edges];
  }

  /** Can `to` reach `from` already? Then an edge from -> to would close a loop. */
  private reaches(start: string, goal: string): boolean {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === goal) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const nx of this.out.get(id) ?? []) stack.push(nx);
    }
    return false;
  }

  /** Reject a cycle when the route is created, so the audio side never has to detect one. */
  addEdge(from: string, to: string): this {
    if (!this.nodes.has(from) || !this.nodes.has(to)) throw new Error(`Unknown node in ${from} > ${to}`);
    if (from === to || this.reaches(to, from)) throw new CycleError(from, to);
    if (this.edges.some((e) => e.from === from && e.to === to)) return this;
    this.edges.push({ from, to });
    this.out.get(from)!.push(to);
    return this;
  }

  removeEdge(from: string, to: string) {
    this.edges = this.edges.filter((e) => !(e.from === from && e.to === to));
    this.out.set(from, (this.out.get(from) ?? []).filter((t) => t !== to));
  }

  /** Kahn's algorithm, O(V + E). */
  topoSort(): string[] {
    const indeg = new Map<string, number>();
    for (const id of this.nodes.keys()) indeg.set(id, 0);
    for (const e of this.edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    const queue = [...indeg.entries()].filter(([, d]) => d === 0).map(([id]) => id);
    const order: string[] = [];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      order.push(id);
      for (const nx of this.out.get(id) ?? []) {
        const d = (indeg.get(nx) ?? 0) - 1;
        indeg.set(nx, d);
        if (d === 0) queue.push(nx);
      }
    }
    return order;
  }

  /** Longest-path pass over the sorted graph, then the compensating delay for every edge. */
  pdc(): PdcResult {
    const order = this.topoSort();
    const arrival: Record<string, number> = {};
    const exit: Record<string, number> = {};
    const into = new Map<string, GEdge[]>();
    for (const e of this.edges) into.set(e.to, [...(into.get(e.to) ?? []), e]);
    for (const id of order) {
      arrival[id] = Math.max(0, ...(into.get(id) ?? []).map((e) => exit[e.from] ?? 0));
      exit[id] = arrival[id]! + (this.nodes.get(id)?.latency ?? 0);
    }
    const delay: Record<string, number> = {};
    for (const e of this.edges) delay[edgeKey(e)] = Math.max(0, (arrival[e.to] ?? 0) - (exit[e.from] ?? 0));
    return { order, arrival, exit, delay, total: (sink) => exit[sink] ?? 0 };
  }
}
