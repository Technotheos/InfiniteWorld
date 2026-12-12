import { wormhole } from './incidents/wormhole';
import { aurora } from './incidents/aurora';
import { nomad } from './incidents/nomad';
import { ronin } from './incidents/ronin';
import type { Mission, Teaser } from './types';

/* ========================================================================== */
/*  Mission list                                                              */
/*  Every incident is a real, publicly documented post-mortem. Code is        */
/*  deliberately simplified for teaching; it is not the original.             */
/*  The data for each mission lives in ./incidents, the shapes in ./types.    */
/* ========================================================================== */

export type {
  Actor,
  Badge,
  Bench,
  BenchControl,
  BenchResult,
  Check,
  CodeLine,
  DeepDive,
  Fix,
  Invariant,
  Meter,
  Mission,
  PacketKind,
  Status,
  Step,
  Teaser,
  Tech,
  TechRow,
  Tone,
} from './types';

export const MISSIONS: Mission[] = [wormhole, aurora, nomad, ronin];

/** Planned missions shown locked on the sector map. Empty now that all four are playable. */
export const TEASERS: Teaser[] = [];

// Positions of the constellation nodes on the sector map (percent of the panel).
export const NODE_POS: Record<string, { x: number; y: number }> = {
  wormhole: { x: 20, y: 46 },
  aurora: { x: 42, y: 26 },
  nomad: { x: 66, y: 50 },
  ronin: { x: 84, y: 28 },
};
export const MAP_ORDER = ['wormhole', 'aurora', 'nomad', 'ronin'];
