/* Export: render the room's song offline (faster than real time, nothing you hear is touched) and write WAV files.
 *
 * The render uses the same voices, effect chain and mix maths as live playback (it imports them from audio.ts),
 * so the file sounds like the room. Mix mode renders everything through the master chain. Stem mode renders each
 * channel on its own, with its own reverb and echo, and leaves out the master compressor, so the stems keep their
 * headroom for mixing elsewhere (they will not sum to exactly the same as the mix, because the compressor in the
 * mix reacts to all channels together). */

import {
  bassNoteOpts,
  CHANNELS,
  channelOfMelodic,
  defaultVel,
  faderGain,
  filterHz,
  KIT_VOICE,
  kitSample,
  makeImpulse,
  mkNoise,
  sendGain,
  swingBeats,
  TRACKS,
  velAmp,
  voice,
  type EngineSnapshot,
} from './audio';
import { loadInstrument, playNote } from './instruments';
import { delaySeconds } from './theory';
import { gainForTarget, measure, type Meter } from './loudness';
import { buildDucks, buildRack } from './daw/rack';
import { ensureWorklet } from './daw/workletUrl';
import type { RackSettings } from './daw/rackTypes';

export const EXPORT_RATE = 44100;
const MASTER = 0.8; // the room's default master level, so the file does not depend on your monitor volume
const TAIL = 3; // seconds after the last bar for reverb and echo to ring out
export const MAX_REPEATS = 8;

export interface RenderOptions {
  /** How many times the pattern plays (a 4-bar loop with 2 repeats is 8 bars). */
  repeats: number;
  /** 'mix': one stereo file. 'stems': one file per channel. */
  mode: 'mix' | 'stems';
  /** Loudness target for the mix, or null to leave the level alone. */
  targetLufs: number | null;
  bits: 16 | 24;
  onProgress?: (pct: number, label: string) => void;
}

export interface RenderedFile {
  name: string;
  blob: Blob;
  meter: Meter;
  /** dB applied by the loudness target (0 when none). */
  appliedDb: number;
  /** false when the ceiling stopped the target being reached. */
  reachedTarget: boolean;
}

const CHANNEL_NAMES = [...TRACKS.map((t) => t.label), 'Chords', 'Melody', 'Bass 808'];

/** Which channels have anything to play: drum rows with steps on, melodic tracks with notes, and the takes. */
export function channelsWithContent(s: EngineSnapshot): number[] {
  const out: number[] = [];
  s.pattern.on.forEach((row, i) => row?.some(Boolean) && out.push(i));
  for (let t = 0; t < 3; t++) if (s.music.notes.some((n) => n.t === t)) out.push(channelOfMelodic(t));
  return out;
}

export const exportLength = (s: EngineSnapshot, repeats: number) => {
  const spb = 60 / s.bpm;
  return s.music.bars * 4 * repeats * spb + TAIL;
};

/** Everything the render needs to be loaded first: each instrument's samples and each kit's drum samples. */
async function prepare(c: BaseAudioContext, s: EngineSnapshot) {
  await Promise.all([...new Set(s.music.instr)].map((id) => loadInstrument(c, id)));
}

interface Graph {
  channelGain: GainNode[];
  seqBus: GainNode;
}

function buildGraph(c: OfflineAudioContext, s: EngineSnapshot, audible: (ch: number) => boolean, withCompressor: boolean, rack: RackSettings | undefined, useWl: boolean): Graph {
  const m = s.music;
  const master = c.createGain();
  master.gain.value = MASTER;
  const seqBus = c.createGain();
  const filt = c.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.value = filterHz(m.filter);
  filt.Q.value = 0.8;
  seqBus.connect(filt);
  if (withCompressor) {
    const comp = c.createDynamicsCompressor();
    if (rack?.on) {
      // the same insert chain you monitored: EQ, saturator, parallel compressor with delay compensation, limiter
      const r = buildRack(c, rack, useWl);
      filt.connect(r.input);
      r.output.connect(comp);
      comp.connect(master);
    } else filt.connect(comp).connect(master);
  } else filt.connect(master);
  master.connect(c.destination);

  const channelGain = Array.from({ length: CHANNELS }, (_, ch) => {
    const g = c.createGain();
    const vol = ch < TRACKS.length ? s.pattern.vol[ch] ?? 80 : m.nvol[ch - TRACKS.length] ?? 80;
    g.gain.value = audible(ch) ? faderGain(vol) : 0;
    g.connect(seqBus);
    return g;
  });
  if (withCompressor && rack?.on && rack.duck.on && useWl) buildDucks(c, rack, channelGain, seqBus);

  // the shared reverb and tempo-synced echo, the same as live
  const revIn = c.createGain();
  const conv = c.createConvolver();
  conv.buffer = makeImpulse(c);
  const revOut = c.createGain();
  revOut.gain.value = 0.9;
  revIn.connect(conv).connect(revOut).connect(seqBus);
  const dlyIn = c.createGain();
  const dly = c.createDelay(2);
  dly.delayTime.value = delaySeconds(m.dlyDiv, s.bpm);
  const fb = c.createGain();
  fb.gain.value = Math.min(0.9, m.dlyFB / 100);
  const tone = c.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 3200;
  const dlyOut = c.createGain();
  dlyOut.gain.value = 0.85;
  dlyIn.connect(dly);
  dly.connect(tone);
  tone.connect(fb).connect(dly);
  tone.connect(dlyOut).connect(seqBus);
  const dlyToRev = c.createGain();
  dlyToRev.gain.value = 0.25;
  tone.connect(dlyToRev).connect(revIn);
  channelGain.forEach((g, ch) => {
    const r = c.createGain();
    r.gain.value = sendGain(m.send[ch]?.[0] ?? 0);
    g.connect(r).connect(revIn);
    const d = c.createGain();
    d.gain.value = sendGain(m.send[ch]?.[1] ?? 0) * 0.9;
    g.connect(d).connect(dlyIn);
  });
  return { channelGain, seqBus };
}

/** Schedule every drum hit, note and take for the whole render. */
function schedule(c: OfflineAudioContext, s: EngineSnapshot, g: Graph, repeats: number) {
  const spb = 60 / s.bpm;
  const noise = mkNoise(c);
  const loopSteps = s.music.bars * 16;
  const total = loopSteps * repeats;
  const pat = s.pattern;
  const opts = bassNoteOpts(s.music.notes);
  let open: { gain: GainNode; src: AudioBufferSourceNode } | null = null;

  for (let k = 0; k < total; k++) {
    const step = k % 16;
    const t = ((k / 4) + swingBeats(step, pat.swing)) * spb;
    for (let tr = 0; tr < pat.on.length; tr++) {
      if (!pat.on[tr]?.[step]) continue;
      const amp = velAmp(pat.vel[tr]?.[step] || defaultVel(tr, step));
      const dest = g.channelGain[tr] ?? g.seqBus;
      const name = KIT_VOICE[tr];
      const ov = name ? s.overrides?.[tr] : undefined;
      const buf = ov ? ov.buffer : name ? kitSample(pat.kits[tr] ?? '', name) : undefined;
      if (!buf) {
        voice(c, noise, dest, tr, step, t, amp);
        continue;
      }
      if (tr === 3 && open) {
        // a closed hat shuts the open one, like a hi-hat pedal
        open.gain.gain.setTargetAtTime(0, t, 0.006);
        try {
          open.src.stop(t + 0.06);
        } catch {
          /* already ended */
        }
        open = null;
      }
      const src = c.createBufferSource();
      src.buffer = buf;
      const gain = c.createGain();
      gain.gain.value = amp * (ov?.gain ?? 1);
      src.connect(gain).connect(dest);
      src.start(t);
      if (tr === 4) open = { gain, src };
    }
  }
  for (let r = 0; r < repeats; r++) {
    for (const n of s.music.notes) {
      const k = r * loopSteps + n.s;
      const t = (k / 4 + swingBeats(n.s % 16, pat.swing)) * spb;
      const ch = channelOfMelodic(n.t);
      playNote(c, noise, g.channelGain[ch] ?? g.seqBus, s.music.instr[n.t] ?? 'piano', t, (n.l * spb) / 4, n.p, n.v, opts.get(n.id) ?? {});
    }
  }
  // takes play where they were recorded, every loop, cut at the end of the pattern (as live)
  const loopBeats = s.music.bars * 4;
  for (let r = 0; r < repeats; r++) {
    for (const tk of s.takes) {
      const pos = ((tk.start_beat % loopBeats) + loopBeats) % loopBeats;
      const src = c.createBufferSource();
      src.buffer = tk.buffer;
      src.connect(g.seqBus);
      const at = (r * loopBeats + pos) * spb;
      src.start(at);
      src.stop(at + Math.min(tk.buffer.duration, (loopBeats - pos) * spb));
    }
  }
}

async function renderOnce(s: EngineSnapshot, repeats: number, audible: (ch: number) => boolean, withCompressor: boolean): Promise<AudioBuffer> {
  const length = Math.ceil(exportLength(s, repeats) * EXPORT_RATE);
  const c = new OfflineAudioContext(2, length, EXPORT_RATE);
  await prepare(c, s);
  const useWl = withCompressor && s.rack?.on ? await ensureWorklet(c) : false;
  const g = buildGraph(c, s, audible, withCompressor, s.rack, useWl);
  schedule(c, s, g, repeats);
  return c.startRendering();
}

/** Drop the silent tail so files do not end in seconds of nothing, but keep the reverb ring-out. */
function trim(chs: Float32Array[], rate: number, minSec: number): Float32Array[] {
  let last = 0;
  for (const ch of chs) for (let i = ch.length - 1; i > last; i--) if (Math.abs(ch[i]!) > 0.0003) { last = i; break; }
  const end = Math.min(chs[0]!.length, Math.max(Math.ceil(minSec * rate), last + Math.ceil(0.25 * rate)));
  return chs.map((c) => c.slice(0, end));
}

/** Little-endian PCM WAV, 16 or 24 bit. 16-bit gets triangular dither so quiet fades do not turn grainy. */
export function encodeWav(chs: Float32Array[], rate: number, bits: 16 | 24): Blob {
  const frames = chs[0]!.length;
  const nch = chs.length;
  const bytes = bits / 8;
  const dataLen = frames * nch * bytes;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const w = (o: number, str: string) => [...str].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nch, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * nch * bytes, true);
  v.setUint16(32, nch * bytes, true);
  v.setUint16(34, bits, true);
  w(36, 'data');
  v.setUint32(40, dataLen, true);
  let o = 44;
  const max = bits === 16 ? 32767 : 8388607;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < nch; ch++) {
      let x = Math.max(-1, Math.min(1, chs[ch]![i]!)) * max;
      if (bits === 16) x += Math.random() - Math.random(); // TPDF dither, +-1 LSB
      const q = Math.max(-max - 1, Math.min(max, Math.round(x)));
      if (bits === 16) v.setInt16(o, q, true);
      else {
        v.setUint8(o, q & 0xff);
        v.setUint8(o + 1, (q >> 8) & 0xff);
        v.setUint8(o + 2, (q >> 16) & 0xff);
      }
      o += bytes;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

const safe = (s: string) => s.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'track';

export async function renderExport(s: EngineSnapshot, base: string, o: RenderOptions): Promise<RenderedFile[]> {
  const repeats = Math.min(MAX_REPEATS, Math.max(1, Math.round(o.repeats)));
  const minSec = s.music.bars * 4 * repeats * (60 / s.bpm); // never trim into the music itself
  const muted = (ch: number) => (ch < TRACKS.length ? Boolean(s.pattern.mute[ch]) : Boolean(s.music.nmute[ch - TRACKS.length]));
  const out: RenderedFile[] = [];

  if (o.mode === 'mix') {
    o.onProgress?.(0.1, 'Rendering the mix');
    const buf = await renderOnce(s, repeats, (ch) => !muted(ch), true);
    const chs = trim([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate, minSec);
    const before = measure(chs, buf.sampleRate);
    let appliedDb = 0;
    let reached = true;
    if (o.targetLufs !== null && !before.silent) {
      const { gain, reached: r } = gainForTarget(before, o.targetLufs);
      reached = r;
      appliedDb = 20 * Math.log10(gain);
      for (const ch of chs) for (let i = 0; i < ch.length; i++) ch[i] = ch[i]! * gain;
    }
    const meter = appliedDb === 0 ? before : measure(chs, buf.sampleRate);
    o.onProgress?.(0.95, 'Writing the file');
    out.push({ name: `${safe(base)}-mix.wav`, blob: encodeWav(chs, buf.sampleRate, o.bits), meter, appliedDb, reachedTarget: reached });
    return out;
  }

  // stems: one pass per channel that has something to play, and one for the takes if there are any
  const channels = channelsWithContent(s).filter((ch) => !muted(ch));
  const passes: { label: string; audible: (ch: number) => boolean; takes: boolean }[] = channels.map((ch) => ({ label: CHANNEL_NAMES[ch] ?? `Channel ${ch + 1}`, audible: (x: number) => x === ch, takes: false }));
  if (s.takes.length) passes.push({ label: 'Takes', audible: () => false, takes: true });
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i]!;
    o.onProgress?.(i / Math.max(1, passes.length), `Rendering ${p.label}`);
    const snap: EngineSnapshot = p.takes ? { ...s, music: { ...s.music, notes: [] }, pattern: { ...s.pattern, on: s.pattern.on.map(() => Array(16).fill(false)) } } : { ...s, takes: [] };
    const buf = await renderOnce(snap, repeats, p.audible, false);
    const chs = trim([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate, minSec);
    out.push({ name: `${safe(base)}-${String(i + 1).padStart(2, '0')}-${safe(p.label)}.wav`, blob: encodeWav(chs, buf.sampleRate, o.bits), meter: measure(chs, buf.sampleRate), appliedDb: 0, reachedTarget: true });
  }
  o.onProgress?.(0.98, 'Writing files');
  return out;
}
