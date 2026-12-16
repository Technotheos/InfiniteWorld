import { runToEnd, type Env, type RunResult } from './vm/machine';
import type { Specimen } from './vm/specimens';

/** Replays the PRISTINE specimen (never the player's patched copy) against what they claim. */

export interface InputVerdict {
  pass: boolean;
  run: RunResult;
}

export function judgeInput(spec: Specimen, input: string, base: Env = spec.defaultEnv): InputVerdict {
  const run = runToEnd(spec.image, { ...base, input }, spec.files);
  const pass = Boolean(spec.success) && run.exitCode === 0 && run.fault === null && run.screen.includes(spec.success!);
  return { pass, run };
}

/** The player's claim about when the hidden behaviour appears. */
export interface ConditionModel {
  uidFrom: number;
  uidTo: number;
  /** The hour window. When from > to it wraps past midnight (22 to 3 means 22, 23, 0, 1, 2, 3). */
  hourFrom: number;
  hourTo: number;
  effect: string;
}

export const SAMPLE_UIDS = [0, 1, 2, 3, 7, 100, 255];
export const HOURS = Array.from({ length: 24 }, (_, h) => h);

export const inHourWindow = (h: number, from: number, to: number) => (from <= to ? h >= from && h <= to : h >= from || h <= to);

/** Did the run leak? (The hidden behaviour is the one that sends data off the machine.) */
export const leaked = (r: RunResult) => r.net.length > 0;

export interface Mismatch {
  uid: number;
  hour: number;
  actual: boolean;
  predicted: boolean;
}

export interface ConditionVerdict {
  pass: boolean;
  effectOk: boolean;
  mismatches: Mismatch[];
  checked: number;
  /** For drawing: truth[uid index][hour]. */
  truth: boolean[][];
}

export function judgeCondition(spec: Specimen, m: ConditionModel, correctEffect: string): ConditionVerdict {
  const mismatches: Mismatch[] = [];
  const truth: boolean[][] = [];
  let checked = 0;
  for (const uid of SAMPLE_UIDS) {
    const row: boolean[] = [];
    for (const hour of HOURS) {
      const actual = leaked(runToEnd(spec.image, { uid, hour, input: '' }, spec.files));
      const predicted = uid >= m.uidFrom && uid <= m.uidTo && inHourWindow(hour, m.hourFrom, m.hourTo);
      row.push(actual);
      checked++;
      if (actual !== predicted) mismatches.push({ uid, hour, actual, predicted });
    }
    truth.push(row);
  }
  const effectOk = m.effect === correctEffect;
  return { pass: mismatches.length === 0 && effectOk, effectOk, mismatches, checked, truth };
}

export const BACKUPD_EFFECTS: { id: string; text: string }[] = [
  { id: 'rotate', text: 'Rotates old backups to save disk space' },
  { id: 'exfil', text: 'Reads a private key file and sends it to a remote machine' },
  { id: 'shutdown', text: 'Shuts the machine down' },
  { id: 'log', text: 'Writes a log line to the screen' },
];
export const BACKUPD_CORRECT_EFFECT = 'exfil';
