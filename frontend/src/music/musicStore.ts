import { useSyncExternalStore } from 'react';
import { readTags } from './id3';
import { getSession } from '../session';
import { coverUrl, libraryDelete, libraryList, libraryUpload, libraryUrl, type LibSong } from './libraryApi';

/**
 * The music player's brain. One <audio> element for the whole app, so the music keeps playing while you move
 * between Home, the labs and the rooms. Files stay on this device (object URLs): nothing is uploaded.
 *
 * Voice rooms tell this module who is talking (see setVoiceActivity, called from useVoice), and it ducks the
 * music while someone speaks.
 *
 * Songs you add stay on this device until you press Share. A shared song is uploaded once to the server and shows
 * up in everybody's "Shared songs" list; each person decides whether to put it in their own playlist. The ones you
 * picked come back by themselves on your next visit.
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
  /** The original file, kept so it can be shared. Only for songs added from this device. */
  file?: File;
  coverBlob?: Blob;
  /** Set when the song is in the shared library. */
  remote?: string;
  owner?: string;
  mine?: boolean;
  /** When the signed link in `url` stops working (ms). */
  urlExp?: number;
  sharing?: boolean;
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
  /** Everything on the server that is not yet in your playlist. */
  autoShare: boolean;
  library: LibSong[];
  libraryState: 'idle' | 'loading' | 'ready' | 'failed';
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
/**
 * Shared songs this person put in their playlist, remembered per account on this device
 * (a different person signing in on the same browser starts with their own list).
 */
const PICKS_KEY = 'iw.music.picks.v2';
let picked: string[] = [];
/** Library songs this account has already been offered, so a song removed from the playlist stays removed. */
let seen: string[] = [];
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 1000) : []);
function loadPicks(user: string) {
  try {
    const all = JSON.parse(window.localStorage.getItem(PICKS_KEY) ?? '{}') as Record<string, { picked?: unknown; seen?: unknown }>;
    picked = strs(all[user]?.picked);
    seen = strs(all[user]?.seen);
  } catch {
    picked = [];
    seen = [];
  }
}
function savePicks() {
  const user = getSession()?.username;
  if (!user) return;
  try {
    const all = JSON.parse(window.localStorage.getItem(PICKS_KEY) ?? '{}') as Record<string, unknown>;
    all[user] = { picked, seen };
    window.localStorage.setItem(PICKS_KEY, JSON.stringify(all));
  } catch {
    /* private mode: the picks last until the tab closes */
  }
}

/** Songs you add are uploaded for everybody by default; this is the switch. Kept on this device. */
const SHARE_KEY = 'iw.music.autoshare';
let autoShare = (() => {
  try {
    return window.localStorage.getItem(SHARE_KEY) !== '0';
  } catch {
    return true;
  }
})();
export function setAutoShare(on: boolean) {
  autoShare = on;
  try {
    window.localStorage.setItem(SHARE_KEY, on ? '1' : '0');
  } catch {
    /* private mode */
  }
  set({ autoShare: on });
}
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
  autoShare,
  library: [],
  libraryState: 'idle',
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

function flashError(text = ERROR_TEXT) {
  window.clearTimeout(errorTimer);
  set({ error: text });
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
  if (t.remote && (!t.url || Date.now() > (t.urlExp ?? 0))) {
    // A shared song's link is signed and expires: get a fresh one, only when it is actually going to play.
    a.pause();
    a.removeAttribute('src');
    if (!autoplay) return;
    void resolveRemote(t.id).then((ok) => {
      if (state.tracks[state.index]?.id !== t.id) return; // they moved on while we asked
      if (!ok) {
        bad.add(t.id);
        flashError();
        set({ tracks: [...state.tracks] });
        advance(true, true);
        return;
      }
      a.src = state.tracks[state.index]!.url;
      void a.play().catch(() => undefined);
    });
    return;
  }
  a.src = t.url;
  if (autoplay) void a.play().catch(() => undefined); // a rejected play() also fires 'error' for bad files
}

async function resolveRemote(trackId: string): Promise<boolean> {
  const t = state.tracks.find((x) => x.id === trackId);
  if (!t?.remote) return false;
  try {
    const { url, ttl } = await libraryUrl(t.remote);
    set({ tracks: state.tracks.map((x) => (x.id === trackId ? { ...x, url, urlExp: Date.now() + ttl * 900 } : x)) });
    return true;
  } catch {
    return false;
  }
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
    file: f,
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
          x.id === id ? { ...x, title: tags.title || x.title, artist: tags.artist || '', cover, coverBlob: tags.cover ?? undefined } : x,
        ),
      });
    }).catch(() => undefined).then(() => {
      // Upload it so it is kept on the server (title and artist are known by now). Signed-out, or switched off: stays local.
      if (autoShare && getSession()) void shareTrack(id);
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
  if (t.url.startsWith('blob:')) URL.revokeObjectURL(t.url);
  if (t.cover) URL.revokeObjectURL(t.cover);
  if (t.remote) {
    picked = picked.filter((x) => x !== t.remote); // out of MY list; the song stays on the server
    savePicks();
  }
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
  if (!a.getAttribute('src')) return loadIndex(state.index, true); // a shared song that has not been fetched yet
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

/* ------------------------------------------------------------------ the shared library */

const rowToTrack = (s: LibSong): Track => ({
  id: `t${nextId++}`,
  title: s.title,
  artist: s.artist,
  cover: coverUrl(s),
  url: '',
  duration: s.dur_ms / 1000,
  remote: s.id,
  owner: s.owner,
  mine: s.mine,
});

/** Fetches the server's song list, and puts back the songs this person picked on an earlier visit. */
export async function refreshLibrary() {
  if (state.libraryState === 'loading') return;
  set({ libraryState: 'loading' });
  loadPicks(getSession()?.username ?? '');
  let songs: LibSong[];
  try {
    songs = await libraryList();
  } catch {
    set({ libraryState: 'failed' });
    return;
  }
  const have = new Set(state.tracks.map((t) => t.remote).filter(Boolean));
  const ids = new Set(songs.map((s) => s.id));
  const before = picked.length;
  picked = picked.filter((id) => ids.has(id)); // somebody removed it
  if (picked.length !== before) savePicks();
  // Songs I uploaded (from any device) belong in my playlist here too, the first time this device sees them.
  for (const song of songs) if (song.mine && !seen.includes(song.id) && !picked.includes(song.id)) picked.push(song.id);
  seen = songs.map((x) => x.id);
  savePicks();
  const back = songs.filter((s) => picked.includes(s.id) && !have.has(s.id)).map(rowToTrack);
  // Songs that vanished from the server leave the playlist too (unless this device still holds the file).
  const kept = state.tracks.filter((t) => !t.remote || ids.has(t.remote) || t.file);
  const wasEmpty = kept.length === 0;
  // Fresh picture links (they are signed and expire) for shared songs already in the playlist.
  const pic = new Map(songs.map((x) => [x.id, coverUrl(x)]));
  const refreshed = kept.map((t) => (t.remote && !t.file && pic.get(t.remote) ? { ...t, cover: pic.get(t.remote)! } : t));
  set({ tracks: [...refreshed, ...back], library: songs, libraryState: 'ready' });
  if (wasEmpty && back.length) loadIndex(0, false);
  else if (kept.length !== state.tracks.length) set({ index: Math.min(state.index, state.tracks.length - 1) });
}

/** Put a shared song in my playlist. */
export function addFromLibrary(songId: string) {
  const s = state.library.find((x) => x.id === songId);
  if (!s || state.tracks.some((t) => t.remote === songId)) return;
  picked = [...picked, songId];
  savePicks();
  const wasEmpty = state.tracks.length === 0;
  set({ tracks: [...state.tracks, rowToTrack(s)] });
  if (wasEmpty) loadIndex(0, true);
}

/** Upload one of my local songs so everybody can see it. It stays in my playlist. */
export async function shareTrack(trackId: string) {
  const t = state.tracks.find((x) => x.id === trackId);
  if (!t?.file || t.remote || t.sharing) return;
  const patch = (p: Partial<Track>) => set({ tracks: state.tracks.map((x) => (x.id === trackId ? { ...x, ...p } : x)) });
  patch({ sharing: true });
  try {
    const song = await libraryUpload(t.file, t.title, t.artist, t.coverBlob);
    picked = picked.includes(song.id) ? picked : [...picked, song.id];
    savePicks();
    patch({ sharing: false, remote: song.id, owner: song.owner, mine: true, urlExp: Number.MAX_SAFE_INTEGER });
    set({ library: [...state.library.filter((x) => x.id !== song.id), song] });
  } catch (e) {
    patch({ sharing: false });
    flashError((e as Error).message || "Couldn't share this song");
  }
}

export const shareAll = async () => {
  for (const t of state.tracks.filter((x) => x.file && !x.remote)) await shareTrack(t.id);
};

/** Take one of MY songs off the server for everybody. */
export async function deleteShared(songId: string) {
  try {
    await libraryDelete(songId);
  } catch (e) {
    flashError((e as Error).message || "Couldn't remove this song");
    return;
  }
  picked = picked.filter((x) => x !== songId);
  savePicks();
  // A copy of the file on this device keeps playing as a private song.
  set({
    library: state.library.filter((x) => x.id !== songId),
    tracks: state.tracks.filter((t) => t.remote !== songId || t.file).map((t) => (t.remote === songId ? { ...t, remote: undefined, owner: undefined, mine: undefined, urlExp: undefined } : t)),
  });
}

/** Called when somebody signs out: their picks are not the next person's playlist. */
export function resetLibrary() {
  const keep = state.tracks.filter((t) => !t.remote || t.file);
  if (keep.length !== state.tracks.length) {
    const cur = state.tracks[state.index];
    const idx = cur ? keep.findIndex((t) => t.id === cur.id) : -1;
    set({ tracks: keep });
    if (idx < 0) loadIndex(keep.length ? 0 : -1, false);
    else set({ index: idx });
  }
  picked = []; // only in memory: they come back when this person signs in again
  set({ library: [], libraryState: 'idle' });
}
