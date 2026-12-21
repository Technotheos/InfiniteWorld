/* Attaches the rig to the running audio graph, once, after the user has pressed Board the deck (sound cannot start
 * before a click). Builds the rack on the master insert, the kick-keyed ducker on the channels, and the logger tap,
 * and keeps them in step with the settings store. */

import { rackHost, type RackHost } from '../audio';
import { buildDucks, buildRack, type Ducks, type MeterEvent, type Rack } from './rack';
import { getRack, onRack, type RackSettings } from './rackTypes';
import { AudioRing } from './ring';
import { ensureWorklet } from './workletUrl';

export const LOG_SECONDS = 60;

export interface RigLive {
  host: RackHost;
  rack: Rack;
  ducks: Ducks | null;
  worklet: boolean;
  ring: AudioRing;
  /** true when the logger is using the AudioWorklet (false: the older ScriptProcessor fallback) */
  loggerWorklet: boolean;
}

export const meters = { comp: 0, limiter: 0, duck: 0 };
const meterSubs = new Set<() => void>();
export const onMeters = (fn: () => void) => {
  meterSubs.add(fn);
  return () => void meterSubs.delete(fn);
};
const onMeter = (m: MeterEvent) => {
  meters[m.device] = m.gr;
  meterSubs.forEach((f) => f());
};

let starting: Promise<RigLive> | null = null;
let live: RigLive | null = null;
export const getLive = () => live;

export function startRig(): Promise<RigLive> {
  if (!starting) starting = attach().catch((e) => {
    starting = null;
    throw e;
  });
  return starting;
}

async function attach(): Promise<RigLive> {
  const host = rackHost();
  const ctx = host.ctx;
  const worklet = await ensureWorklet(ctx);
  const s0 = getRack();

  const rack = buildRack(ctx, s0, worklet);
  rack.onMeter(onMeter);
  const gate = ctx.createGain();
  host.rackIn.connect(rack.input);
  rack.output.connect(gate).connect(host.rackOut);

  let ducks: Ducks | null = null;
  if (worklet) {
    ducks = buildDucks(ctx, effective(s0), host.channelGain, host.seqBus);
    ducks.onMeter(onMeter);
  }

  const apply = (s: RackSettings) => {
    const now = ctx.currentTime;
    rack.update(s);
    ducks?.update(effective(s));
    gate.gain.setTargetAtTime(s.on ? 1 : 0, now, 0.015);
    host.rackBypass.gain.setTargetAtTime(s.on ? 0 : 1, now, 0.015);
  };
  gate.gain.value = s0.on ? 1 : 0;
  host.rackBypass.gain.value = s0.on ? 0 : 1;
  onRack(apply);

  // the logger: last 60 s of the master, ready to save as a WAV
  const ring = new AudioRing(ctx.sampleRate, LOG_SECONDS);
  let loggerWorklet = false;
  const silent = ctx.createGain();
  silent.gain.value = 0;
  silent.connect(ctx.destination);
  if (worklet) {
    try {
      const grab = new AudioWorkletNode(ctx, 'iw-grab', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      grab.port.onmessage = (e) => e.data?.type === 'chunk' && ring.push(e.data.l, e.data.r);
      host.master.connect(grab);
      grab.connect(silent);
      loggerWorklet = true;
    } catch {
      /* fall through to the older node */
    }
  }
  if (!loggerWorklet) {
    const sp = ctx.createScriptProcessor(4096, 2, 2);
    sp.onaudioprocess = (e) => ring.push(new Float32Array(e.inputBuffer.getChannelData(0)), new Float32Array(e.inputBuffer.getChannelData(Math.min(1, e.inputBuffer.numberOfChannels - 1))));
    host.master.connect(sp);
    sp.connect(silent);
  }

  live = { host, rack, ducks, worklet, ring, loggerWorklet };
  return live;
}

/** The ducker follows the master switch: with the rack off, nothing ducks. */
function effective(s: RackSettings): RackSettings {
  return { ...s, duck: { ...s.duck, on: s.on && s.duck.on } };
}
