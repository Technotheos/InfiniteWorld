/* Imported sounds, kept on this device in IndexedDB so they are still there tomorrow. They are stored as the
 * original (compressed) file, so a save costs about the file size, and are decoded again when the Rig opens.
 * Three caps keep it safe: total bytes, total decoded seconds (decoded audio is what costs memory), and count.
 * Stored records are validated on the way back in. Nothing here ever touches the network. */

export const MAX_STORE_BYTES = 120 * 1024 * 1024;
export const MAX_STORE_SECONDS = 300;
export const MAX_STORED = 48;
export const MAX_RECORD_BYTES = 25 * 1024 * 1024;

export interface StoredSound {
  id: string;
  sha: string;
  name: string;
  mime: string;
  bytes: ArrayBuffer;
  seconds: number;
  added: number;
}

export type Budget = 'ok' | 'bytes' | 'seconds' | 'count';

/** Would adding this sound stay inside the caps? Pure, so the rule is tested. */
export function budgetAllows(existing: { bytes: number; seconds: number }[], add: { bytes: number; seconds: number }): Budget {
  if (existing.length >= MAX_STORED) return 'count';
  if (existing.reduce((s, e) => s + e.bytes, 0) + add.bytes > MAX_STORE_BYTES) return 'bytes';
  if (existing.reduce((s, e) => s + e.seconds, 0) + add.seconds > MAX_STORE_SECONDS) return 'seconds';
  return 'ok';
}

export const BUDGET_TEXT: Record<Exclude<Budget, 'ok'>, string> = {
  count: `the limit is ${MAX_STORED} saved sounds`,
  bytes: `saved sounds are limited to ${Math.round(MAX_STORE_BYTES / 1048576)} MB in total`,
  seconds: `saved sounds are limited to ${MAX_STORE_SECONDS} seconds in total`,
};

/** A record read back from storage, or null if it is not exactly what we wrote. */
export function validStored(x: unknown): StoredSound | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== 'string' || !/^import:[0-9a-f]{16}$/.test(r.id)) return null;
  if (typeof r.sha !== 'string' || r.sha.length > 80) return null;
  if (typeof r.name !== 'string' || typeof r.mime !== 'string') return null;
  if (!(r.bytes instanceof ArrayBuffer) || r.bytes.byteLength === 0 || r.bytes.byteLength > MAX_RECORD_BYTES) return null;
  if (typeof r.seconds !== 'number' || !Number.isFinite(r.seconds) || r.seconds <= 0 || r.seconds > 30) return null;
  return { id: r.id, sha: r.sha, name: r.name.slice(0, 48), mime: r.mime.startsWith('audio/') ? r.mime.slice(0, 60) : '', bytes: r.bytes, seconds: r.seconds, added: typeof r.added === 'number' ? r.added : 0 };
}

export interface SoundStore {
  all(): Promise<StoredSound[]>;
  put(s: StoredSound): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

const DB = 'iw-studio-sounds';
const OS = 'sounds';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore(OS, { keyPath: 'id' });
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => {
  tx.oncomplete = () => res();
  tx.onabort = tx.onerror = () => rej(tx.error);
});

/** The IndexedDB store, or null where it does not exist or is blocked (private windows in some browsers). */
export function openSoundStore(): SoundStore | null {
  if (typeof indexedDB === 'undefined') return null;
  let db: Promise<IDBDatabase> | null = null;
  const get = () => (db ??= open());
  return {
    async all() {
      const d = await get();
      return new Promise((res, rej) => {
        const rq = d.transaction(OS).objectStore(OS).getAll();
        rq.onsuccess = () => res((rq.result as unknown[]).map(validStored).filter((s): s is StoredSound => s != null));
        rq.onerror = () => rej(rq.error);
      });
    },
    async put(s) {
      const d = await get();
      const tx = d.transaction(OS, 'readwrite');
      tx.objectStore(OS).put(s);
      await done(tx);
    },
    async remove(id) {
      const d = await get();
      const tx = d.transaction(OS, 'readwrite');
      tx.objectStore(OS).delete(id);
      await done(tx);
    },
    async clear() {
      const d = await get();
      const tx = d.transaction(OS, 'readwrite');
      tx.objectStore(OS).clear();
      await done(tx);
    },
  };
}
