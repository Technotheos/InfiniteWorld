/* The sound library behind the browser: the built-in pack (generated and analysed on first open) plus any audio
 * files you drop in. Everything is analysed in this tab and imported audio is never uploaded. Imports are saved on
 * this device (IndexedDB, within the caps in soundStore.ts) and come back next visit; favourites and use counts are
 * remembered too. */

import { BANK, BANK_RATE } from './synthBank';
import { classify, embedding, extract, normalizeGain, tagsFor, type Role } from './features';
import type { SoundLike } from './soundQuery';
import { BUDGET_TEXT, MAX_STORE_BYTES, MAX_STORE_SECONDS, MAX_STORED, budgetAllows, openSoundStore, type SoundStore } from './soundStore';

export interface Sound extends SoundLike {
  source: 'bank' | 'import';
  kind: 'oneshot' | 'loop';
  embedding: Float32Array;
  rmsDb: number;
  peakDb: number;
  /** dominant pitch class 0..11 when tonal */
  pitchClass?: number;
  buffer: AudioBuffer;
  /** 96 columns of peak level 0..1, for the waveform strip */
  peaks: Float32Array;
  /** level-matching gain so a louder file does not just sound better */
  gain: number;
  useCount: number;
}

export const MAX_IMPORTS = 64;
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
export const MAX_IMPORT_SECONDS = 30;
const STORE = 'iw.studio.sounds.v1';

const mono = (b: AudioBuffer): Float32Array => {
  if (b.numberOfChannels === 1) return b.getChannelData(0);
  const out = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] = out[i]! + d[i]! / b.numberOfChannels;
  }
  return out;
};

const peaksOf = (x: Float32Array, cols = 96): Float32Array => {
  const out = new Float32Array(cols);
  const step = Math.max(1, Math.floor(x.length / cols));
  let top = 1e-9;
  for (let c = 0; c < cols; c++) {
    let m = 0;
    for (let i = c * step; i < Math.min(x.length, (c + 1) * step); i++) m = Math.max(m, Math.abs(x[i]!));
    out[c] = m;
    top = Math.max(top, m);
  }
  for (let c = 0; c < cols; c++) out[c] = out[c]! / top;
  return out;
};

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  try {
    const d = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // insecure context: a cheap content hash is still fine for de-duplication
    let h = 2166136261;
    const v = new Uint8Array(bytes);
    for (let i = 0; i < v.length; i += 7) h = Math.imul(h ^ v[i]!, 16777619);
    return `fnv${(h >>> 0).toString(16)}${v.length}`;
  }
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

class SoundLibrary {
  sounds: Sound[] = [];
  ready = false;
  /** true once the saved imports have been loaded back (held sounds can only be restored after this) */
  restored = false;
  private store: SoundStore | null = openSoundStore();
  private saved = new Map<string, { bytes: number; seconds: number }>();
  private shaOf = new Map<string, string>();
  private loading: Promise<void> | null = null;
  private subs = new Set<() => void>();
  private fav = new Set<string>();
  private uses: Record<string, number> = {};
  private hashes = new Set<string>();

  constructor() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE) ?? '{}');
      if (Array.isArray(raw.fav)) this.fav = new Set(raw.fav.filter((x: unknown) => typeof x === 'string'));
      if (raw.uses && typeof raw.uses === 'object') for (const [k, v] of Object.entries(raw.uses)) if (typeof v === 'number') this.uses[k] = v;
    } catch {
      /* first visit, or storage is blocked */
    }
  }

  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }
  private emit() {
    this.subs.forEach((f) => f());
  }
  private persist() {
    try {
      localStorage.setItem(STORE, JSON.stringify({ fav: [...this.fav], uses: this.uses }));
    } catch {
      /* ignore */
    }
  }

  get(id: string) {
    return this.sounds.find((s) => s.id === id);
  }

  /** Generates and analyses the built-in pack, yielding to the browser between sounds so the page never freezes. */
  init(): Promise<void> {
    if (!this.loading) {
      this.loading = (async () => {
        for (const b of BANK) {
          const x = b.make();
          this.add(b.id, b.name, 'bank', x, BANK_RATE, this.bufferFrom(x, BANK_RATE));
          await tick();
        }
        this.ready = true;
        this.emit();
        await this.restore();
        this.restored = true;
        this.emit();
      })();
    }
    return this.loading;
  }

  private bufferFrom(x: Float32Array, rate: number): AudioBuffer {
    const b = new AudioBuffer({ length: x.length, sampleRate: rate, numberOfChannels: 1 });
    b.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
    return b;
  }

  private add(id: string, name: string, source: Sound['source'], x: Float32Array, rate: number, buffer: AudioBuffer) {
    const f = extract(x, rate);
    const role: Role = classify(f);
    this.sounds.push({
      id,
      name,
      source,
      role,
      tags: tagsFor(f),
      kind: role === 'loop' || f.durationMs > 4000 ? 'loop' : 'oneshot',
      durationMs: f.durationMs,
      embedding: embedding(f),
      rmsDb: f.rmsDb,
      peakDb: f.peakDb,
      pitchClass: f.pitchClass,
      buffer,
      peaks: peaksOf(x),
      gain: normalizeGain(f.rmsDb, f.peakDb),
      favorite: this.fav.has(id),
      useCount: this.uses[id] ?? 0,
    });
  }

  /** Bring back the imports saved on this device. A record that no longer decodes is deleted rather than kept forever. */
  private async restore() {
    const store = this.store;
    if (!store) return;
    let recs: Awaited<ReturnType<SoundStore['all']>> = [];
    try {
      recs = await store.all();
    } catch {
      return; // storage blocked: the Rig still works, it just cannot remember
    }
    const dec = new OfflineAudioContext(1, 1, 44100);
    for (const r of recs.sort((a, b) => a.added - b.added)) {
      if (this.get(r.id)) continue;
      try {
        const buf = await dec.decodeAudioData(r.bytes.slice(0));
        if (buf.duration > MAX_IMPORT_SECONDS) throw new Error('too long');
        this.hashes.add(r.sha);
        this.shaOf.set(r.id, r.sha);
        this.saved.set(r.id, { bytes: r.bytes.byteLength, seconds: r.seconds });
        this.add(r.id, r.name, 'import', mono(buf), buf.sampleRate, buf);
      } catch {
        void store.remove(r.id).catch(() => {});
      }
      await tick();
    }
  }

  /** Save one import. Returns null on success, or a plain reason it was not kept. */
  private async save(id: string, sha: string, name: string, mime: string, bytes: ArrayBuffer, seconds: number): Promise<string | null> {
    if (!this.store) return 'this browser does not allow saving';
    if (!/^[0-9a-f]{64}$/.test(sha)) return 'this browser could not fingerprint it';
    const b = budgetAllows([...this.saved.values()], { bytes: bytes.byteLength, seconds });
    if (b !== 'ok') return BUDGET_TEXT[b];
    try {
      await this.store.put({ id, sha, name, mime: mime.startsWith('audio/') ? mime : '', bytes, seconds, added: Date.now() });
      this.saved.set(id, { bytes: bytes.byteLength, seconds });
      this.shaOf.set(id, sha);
      void navigator.storage?.persist?.().catch(() => {}); // asks the browser not to evict it; fine if refused
      return null;
    } catch {
      return 'storage is full or blocked';
    }
  }

  /** What is saved on this device, for the browser's footer. */
  storageInfo() {
    let bytes = 0;
    let seconds = 0;
    for (const v of this.saved.values()) { bytes += v.bytes; seconds += v.seconds; }
    return { available: this.store != null, count: this.saved.size, bytes, seconds, maxBytes: MAX_STORE_BYTES, maxSeconds: MAX_STORE_SECONDS, maxCount: MAX_STORED };
  }

  /** Remove an imported sound from the library and from this device. Built-in sounds cannot be removed. */
  async remove(id: string) {
    const s = this.get(id);
    if (!s || s.source !== 'import') return;
    this.sounds.splice(this.sounds.indexOf(s), 1);
    const sha = this.shaOf.get(id);
    if (sha) this.hashes.delete(sha);
    this.shaOf.delete(id);
    this.saved.delete(id);
    this.fav.delete(id);
    delete this.uses[id];
    this.persist();
    this.emit();
    try {
      await this.store?.remove(id);
    } catch {
      /* it will be cleaned up next time it fails to match */
    }
  }

  async clearImports() {
    for (const s of this.sounds.filter((x) => x.source === 'import')) await this.remove(s.id);
    try {
      await this.store?.clear();
    } catch {
      /* ignore */
    }
  }

  /** Decode, analyse and add dropped files. Returns what happened so the UI can say it plainly. */
  async importFiles(files: File[]): Promise<{ added: number; duplicates: number; rejected: string[]; saved: number; notSaved: string[] }> {
    const res = { added: 0, duplicates: 0, rejected: [] as string[], saved: 0, notSaved: [] as string[] };
    const dec = new OfflineAudioContext(1, 1, 44100);
    for (const file of files) {
      if (this.sounds.filter((s) => s.source === 'import').length >= MAX_IMPORTS) {
        res.rejected.push(`${file.name}: the limit is ${MAX_IMPORTS} imported sounds`);
        continue;
      }
      if (file.size > MAX_IMPORT_BYTES) {
        res.rejected.push(`${file.name}: over 25 MB`);
        continue;
      }
      try {
        const bytes = await file.arrayBuffer();
        const sha = await sha256Hex(bytes);
        if (this.hashes.has(sha)) {
          res.duplicates++;
          continue;
        }
        const buf = await dec.decodeAudioData(bytes.slice(0));
        if (buf.duration > MAX_IMPORT_SECONDS) {
          res.rejected.push(`${file.name}: longer than ${MAX_IMPORT_SECONDS} seconds`);
          continue;
        }
        this.hashes.add(sha);
        const name = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 48) || 'Imported sound';
        const id = `import:${sha.slice(0, 16)}`;
        this.add(id, name, 'import', mono(buf), buf.sampleRate, buf);
        res.added++;
        const why = await this.save(id, sha, name, file.type, bytes, buf.duration);
        if (why) res.notSaved.push(`${name}: ${why}`);
        else res.saved++;
        await tick();
      } catch {
        res.rejected.push(`${file.name}: could not be read as audio`);
      }
    }
    this.emit();
    return res;
  }

  toggleFav(id: string) {
    const s = this.get(id);
    if (!s) return;
    s.favorite = !s.favorite;
    if (s.favorite) this.fav.add(id);
    else this.fav.delete(id);
    this.persist();
    this.emit();
  }

  bumpUse(id: string) {
    const s = this.get(id);
    if (!s) return;
    s.useCount++;
    this.uses[id] = s.useCount;
    this.persist();
  }
}

export const library = new SoundLibrary();
