import type { V3, Hue } from './math';

/* ========================================================================== */
/*  Mission data model                                                        */
/*  Every incident is a real, publicly documented post-mortem. Code and       */
/*  numbers are deliberately simplified for teaching; they are not the        */
/*  original source or the exact on-chain figures.                            */
/* ========================================================================== */

export type PacketKind = 'ok' | 'sig' | 'bad';
export type Tone = 'ok' | 'bad' | 'warn';

export interface Actor {
  id: string;
  label: string;
  sub?: string;
  pos: V3;
  kind: 'core' | 'gate' | 'swarm' | 'shard';
  hue: Hue;
}

/** One line of the wire inspector: a decoded field, a storage read, an account. */
export interface TechRow {
  k: string;
  v: string;
  tone?: Tone;
}

/** One verification the receiving contract performs. Drawn on the canvas, one at a time. */
export interface Check {
  label: string;
  pass: boolean;
  /** The vulnerable code never runs this check at all. Drawn amber, not red. */
  skipped?: boolean;
}

/** What the wire looked like at one step: the call, the decoded data and the checks run. */
export interface Tech {
  /** The call as a developer would read it, e.g. `Replica.process(bytes)`. */
  call?: string;
  rows?: TechRow[];
  checks?: Check[];
}

/** A persistent state label under an actor, set when a step lands. */
export interface Badge {
  actor: string;
  text: string;
  tone: Tone;
}

export interface Step {
  from: string;
  to: string;
  kind: PacketKind;
  title: string;
  chip: string;
  /** A short monospace line under the chip, e.g. a hash or a calldata fragment. */
  payload?: string;
  detail: string;
  /** In the patched replay the exploit is stopped at this step. */
  blockable?: boolean;
  blockedText?: string;
  impact?: boolean;
  /** Meter values that are set when this step lands. */
  after?: Record<string, number>;
  /** Technical detail for the inspector and the on-canvas check card. */
  tech?: Tech;
  /** Replaces `tech` in the patched replay when this step is the one being blocked. */
  techBlocked?: Tech;
  /** State label that appears on an actor once this step lands (skipped when blocked). */
  badge?: Badge;
}

/**
 * Meters come as a pair: the first is the backing (what the system really holds
 * or was really authorised), the second is the claims made against it.
 * The balance sheet in the scene plots them against each other.
 */
export interface Meter {
  id: string;
  label: string;
  start: number;
}

export interface Status {
  tone: 'idle' | 'ok' | 'bad';
  text: string;
}

export interface CodeLine {
  n: number;
  code: string;
  note?: string;
}

export interface Fix {
  id: string;
  title: string;
  body: string;
  correct: boolean;
  why: string;
}

export interface Invariant {
  name: string;
  /** The property the bridge must always satisfy, written as a formula. */
  expr: string;
  note: string;
  /** Evaluated live against the meters while the replay runs. */
  holds: (m: Record<string, number>) => boolean;
}

export interface BenchControl {
  id: string;
  label: string;
  options: { v: string; label: string }[];
  initial: string;
}

export interface BenchResult {
  rows: TechRow[];
  verdict: { tone: 'ok' | 'bad'; text: string };
}

/** A tiny model of the vulnerable condition: flip the inputs, see what the system does. */
export interface Bench {
  title: string;
  intro: string;
  controls: BenchControl[];
  run: (v: Record<string, string>) => BenchResult;
}

export interface DeepDive {
  title: string;
  body: string;
  /** Optional monospace snippet (calldata, a trace, a config). */
  code?: string;
}

export interface Mission {
  id: string;
  title: string;
  chain: string;
  date: string;
  loss: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  /** What class of bug this is, shown as a tag. */
  vulnClass: string;
  tagline: string;
  story: string[];
  facts: { k: string; v: string }[];
  watchFor: string[];
  actors: Actor[];
  steps: Step[];
  meters: [Meter, Meter];
  status: (m: Record<string, number>) => Status;
  invariant: Invariant;
  code: {
    title: string;
    lines: CodeLine[];
    vulnerable: number[];
    hint: string;
    explain: string;
  };
  bench: Bench;
  fixes: Fix[];
  deepDive: DeepDive[];
  /** Signals a monitoring team could have alerted on. */
  detect: string[];
  lessons: string[];
  sources: string;
}

export interface Teaser {
  id: string;
  title: string;
  date: string;
  loss: string;
  tagline: string;
}
