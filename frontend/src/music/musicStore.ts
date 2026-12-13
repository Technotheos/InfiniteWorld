import { useSyncExternalStore } from 'react';
import { readTags } from './id3';

/**
 * The music player's brain. One <audio> element for the whole app, so the music keeps playing while you move
 * between Home, the labs and the rooms. Files stay on this device (object URLs): nothing is uploaded.
 *
 * Voice rooms tell this module who is talking (see setVoiceActivity, called from useVoice), and it ducks the
 * music while someone speaks.
 */

export type Repeat = 'off' | 'all' | 'one';

export interface Track {
  id: string;
  title: string;
  artist: string;
  /** Album art read from the file's own tags (MP3 / ID3), as a local blob URL. Empty when the file has none. */
  cover: string;
  url: string;
  /** Seconds, 0 until the browser has read the file's header. */
  duration: number;
}

export interface MusicState {
  tracks: Track[];
  /** Index into `tracks`, or -1 when nothing is loaded. */
  index: number;
  playing: boolean;
  time: number;
  duration: number;
  /** What the listener chose, 0..1. */
  volume: number;
  muted: boolean;
  /** What is actually heard: volume, muted and ducking applied. */
  shownVolume: number;
  ducking: boolean;
  shuffle: boolean;
  repeat: Repeat;
  /** A short message such as "Couldn't play this file". Clears itself. */
  error: string | null;
  /** Your microphone is on while music is playing: the one-line notice shows (once per visit). */
  micNotice: boolean;
}

const KEY = 'iw.music.v1';
const DUCK_GAIN = 0.3;
const DUCK_RELEASE_MS = 700;
export const ERROR_TEXT = "Couldn't play this file";

/* ------------------------------------------------------------------ prefs */

interface Saved { volume: number; muted: boolean; shuffle: boolean; repeat: Repeat }

function loadSaved(): Saved {
  const d: Saved = { volume: 0.7, muted: false, shuffle: false, repeat: 'off' };
  try {
    const p = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return {
      volume: typeof p.volume === 'number' && p.volume >= 0 && p.volume <= 1 ? p.volume : d.volume,
      muted: typeof p.muted === 'boolean' ? p.muted : d.muted,
      shuffle: typeof p.shuffle === 'boolean' ? p.shuffle : d.shuffle,
      repeat: p.repeat === 'all' || p.repeat === 'one' ? p.repeat : 'off',
    };
  } catch {
    return d;
  }
}

function save() {
  try {
    const { volume, muted, shuffle, repeat } = state;
    window.localStorage.setItem(KEY, JSON.stringify({ volume, muted, shuffle, repeat }));
  } catch {
    /* private mode: keep it in memory */
  }
}

/* ------------------------------------------------------------------ state */

const saved = loadSaved();
let state: MusicState = {
  tracks: [],
  index: -1,
  playing: false,
  time: 0,
  duration: 0,
  volume: saved.volume,
  muted: saved.muted,
  shownVolume: saved.muted ? 0 : saved.volume,
  ducking: false,
  shuffle: saved.shuffle,
  repeat: saved.repeat,
  error: null,
  micNotice: false,
};
const listeners = new Set<() => void>();

function set(patch: Partial<MusicState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const getMusic = () => state;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useMusic = () => useSyncExternalStore(subscribe, getMusic, getMusic);

/* ------------------------------------------------------------------ audio */

let audio: HTMLAudioElement | null = null;
let nextId = 1;
let errorTimer = 0;
const bad = new Set<string>(); // tracks the browser could not play

function el(): HTMLAudioElement {
  if (audio) return audio;
  const a = new Audio();
  a.preload = 'auto';
  a.addEventListener('timeupdate', () => set({ time: a.currentTime }));
  a.addEventListener('durationchange', () => {
    if (Number.isFinite(a.duration)) {
      const t = state.tracks[state.index];
      set({
        duration: a.duration,
        tracks: t && t.duration !== a.duration ? state.tracks.map((x) => (x.id === t.id ? { ...x, duration: a.duration } : x)) : state.tracks,
      });
    }
  });
  a.addEventListener('play', () => {
    set({ playing: true });
    maybeMicNotice(); // the mic was already on when the music started
  });
  a.addEventListener('pause', () => set({ playing: false }));
  a.addEventListener('ended', () => advance(true));
  a.addEventListener('error', () => {
    const t = state.tracks[state.index];
    if (!t) return;
    bad.add(t.id);
    flashError();
    set({ playing: false });
    advance(true, true); // skip it
  });
  audio = a;
  applyVolume();
  return a;
}

function flashError() {
  window.clearTimeout(errorTimer);
  set({ error: ERROR_TEXT });
  errorTimer = window.setTimeout(() => set({ error: null }), 4500);
}

function targetVolume() {
  return state.muted ? 0 : state.volume;
}

function applyVolume() {
  if (audio) audio.volume = Math.max(0, Math.min(1, state.shownVolume));
}

/** Ease the heard volume toward its target so ducking is a dip, not a jolt. */
let rampTimer = 0;
function ramp() {
  window.clearInterval(rampTimer);
  rampTimer = window.setInterval(() => {
    const goal = targetVolume() * (state.ducking ? DUCK_GAIN : 1);
    const diff = goal - state.shownVolume;
    if (Math.abs(diff) < 0.008) {
      window.clearInterval(rampTimer);
      set({ shownVolume: goal });
    } else {
      set({ shownVolume: state.shownVolume + diff * 0.25 });
    }
    applyVolume();
  }, 40);
}

function loadIndex(i: number, autoplay: boolean) {
  const a = el();
  const t = state.tracks[i];
  if (!t) {
    a.pause();
    a.removeAttribute('src');
    a.load();
    set({ index: -1, playing: false, time: 0, duration: 0 });
    return;
  }
  set({ index: i, time: 0, duration: t.duration });
  a.src = t.url;
  if (autoplay) void a.play().catch(() => undefined); // a rejected play() also fires 'error' for bad files
}

function pickNext(forward: boolean, fromEnded: boolean): number {
  const { tracks, index, shuffle, repeat } = state;
  const n = tracks.length;
  if (n === 0) return -1;
  if (fromEnded && repeat === 'one') return index;
  const playable = tracks.map((t, i) => (bad.has(t.id) ? -1 : i)).filter((i) => i >= 0);
  if (playable.length === 0) return -1;
  if (shuffle && playable.length > 1) {
    const others = playable.filter((i) => i !== index);
    return others[Math.floor(Math.random() * others.length)]!;
  }
  let i = index;
  for (let step = 0; step < n; step++) {
    i += forward ? 1 : -1;
    if (i >= n || i < 0) {
      // Reached an end: stop after the last track unless repeating (a manual next/previous always wraps).
      if (fromEnded && repeat === 'off') return -1;
      i = (i + n) % n;
    }
    if (!bad.has(tracks[i]!.id)) return i;
  }
  return -1;
}

function advance(fromEnded: boolean, forward = true) {
  const i = pickNext(forward, fromEnded);
  if (i < 0) {
    // End of the list: rewind to the first playable track, paused.
    const first = state.tracks.findIndex((t) => !bad.has(t.id));
    if (first >= 0 && state.tracks.length > 0) loadIndex(first, false);
    else set({ playing: false });
    return;
  }
  loadIndex(i, true);
}

/* ------------------------------------------------------------------ actions */

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba|webm|mp4)$/i;
export const isAudioFile = (f: File) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name);

export function addFiles(files: Iterable<File>) {
  const list = Array.from(files);
  const accepted = list.filter(isAudioFile);
  if (accepted.length < list.length) flashError();
  if (accepted.length === 0) return;
  const added: Track[] = accepted.map((f) => ({
    id: `t${nextId++}`,
    title: f.name.replace(AUDIO_EXT, '').replace(/[_]+/g, ' ').trim() || f.name,
    artist: '',
    cover: '',
    url: URL.createObjectURL(f),
    duration: 0,
  }));
  const wasEmpty = state.tracks.length === 0;
  set({ tracks: [...state.tracks, ...added] });
  if (wasEmpty) loadIndex(0, true);
  // Read each file's real title, artist and cover art from its tags, in the background.
  accepted.forEach((f, n) => {
    const id = added[n]!.id;
    void readTags(f).then((tags) => {
      const cover = tags.cover ? URL.createObjectURL(tags.cover) : '';
      if (!state.tracks.some((x) => x.id === id)) {
        if (cover) URL.revokeObjectURL(cover); // removed while we were reading
        return;
      }
      set({
        tracks: state.tracks.map((x) =>
          x.id === id ? { ...x, title: tags.title || x.title, artist: tags.artist || '', cover } : x,
        ),
      });
    });
  });
  // Read each file's length in the background, so the playlist can show durations.
  for (const t of added) {
    const probe = new Audio();
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration)) set({ tracks: state.tracks.map((x) => (x.id === t.id ? { ...x, duration: probe.duration } : x)) });
      probe.removeAttribute('src');
    };
    probe.onerror = () => {
      bad.add(t.id);
      set({ tracks: [...state.tracks] }); // repaint
    };
    probe.src = t.url;
  }
}

export function removeTrack(id: string) {
  const i = state.tracks.findIndex((t) => t.id === id);
  if (i < 0) return;
  const t = state.tracks[i]!;
  const tracks = state.tracks.filter((x) => x.id !== id);
  URL.revokeObjectURL(t.url);
  if (t.cover) URL.revokeObjectURL(t.cover);
  bad.delete(id);
  if (i === state.index) {
    const wasPlaying = state.playing;
    set({ tracks });
    if (tracks.length === 0) loadIndex(-1, false);
    else loadIndex(Math.min(i, tracks.length - 1), wasPlaying);
  } else {
    set({ tracks, index: i < state.index ? state.index - 1 : state.index });
  }
}

export function playIndex(i: number) {
  if (i === state.index) return toggle();
  loadIndex(i, true);
}

export function toggle() {
  if (state.index < 0) return;
  const a = el();
  if (a.paused) void a.play().catch(() => undefined);
  else a.pause();
}

export const next = () => advance(false, true);

export function prev() {
  const a = el();
  if (a.currentTime > 3 || state.tracks.length < 2) {
    a.currentTime = 0;
    set({ time: 0 });
  } else advance(false, false);
}

export function seek(t: number) {
  if (state.index < 0) return;
  const a = el();
  const d = Number.isFinite(a.duration) ? a.duration : state.duration;
  a.currentTime = Math.max(0, Math.min(d || 0, t));
  set({ time: a.currentTime });
}

export function setVolume(v: number) {
  set({ volume: Math.max(0, Math.min(1, v)), muted: false });
  save();
  ramp();
}

export function toggleMute() {
  set({ muted: !state.muted });
  save();
  ramp();
}

export function toggleShuffle() {
  set({ shuffle: !state.shuffle });
  save();
}

export function cycleRepeat() {
  set({ repeat: state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off' });
  save();
}

/* ------------------------------------------------------------------ voice rooms */

let releaseTimer = 0;
let noticeShown = false;
let micOn = false;
let noticeTimer = 0;

/**
 * Called by the voice hook. `others` is true while someone else is talking, `mic` while your own mic is live.
 * Your own voice does not duck the music (it would pump every time you cough); it gets the one-time notice.
 */
export function setVoiceActivity({ mic, others }: { mic: boolean; others: boolean }) {
  if (others) {
    window.clearTimeout(releaseTimer);
    if (!state.ducking) {
      set({ ducking: true });
      ramp();
    }
  } else if (state.ducking) {
    window.clearTimeout(releaseTimer);
    releaseTimer = window.setTimeout(() => {
      set({ ducking: false });
      ramp();
    }, DUCK_RELEASE_MS);
  }
  micOn = mic;
  if (!mic) {
    window.clearTimeout(noticeTimer);
    if (state.micNotice) set({ micNotice: false });
  } else maybeMicNotice();
}

function maybeMicNotice() {
  if (!micOn || noticeShown || !state.playing) return;
  noticeShown = true;
  set({ micNotice: true });
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => set({ micNotice: false }), 7000);
}

export const dismissMicNotice = () => set({ micNotice: false });
export const isBad = (id: string) => bad.has(id);
