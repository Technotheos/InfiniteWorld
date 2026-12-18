import { API_URL } from './components/authApi';
import { getSession, getToken } from './session';

/**
 * Lab progress follows the account.
 *
 * The labs keep working from this browser's storage (iw.missions.*, iw.trace.*, iw.teardown.*, iw.chain.*, iw.ai.*),
 * exactly as before. This module keeps a copy on the server: when someone signs in their saved progress is pulled
 * into the browser BEFORE any lab reads it, and later changes are pushed a few seconds after they happen.
 *
 * Two people sharing one browser never see each other's progress: the storage is cleared when the account changes.
 * If the same lab was changed on two devices, the change made on THIS device since the last sync is kept.
 */

const SYNCED = /^iw\.(missions|chain|ai|teardown|trace)\.[a-z0-9._-]{1,60}$/;
const META = 'iw.labsync.v1';
const PUSH_EVERY_MS = 4000;
const PULL_TIMEOUT_MS = 3500;

interface Meta {
  user: string | null;
  /** key -> fingerprint of the value last known to be on the server */
  synced: Record<string, string>;
}

const fp = (v: string) => {
  let h = 5381;
  for (let i = 0; i < v.length; i++) h = ((h << 5) + h + v.charCodeAt(i)) | 0;
  return `${v.length}:${h}`;
};

function readMeta(): Meta {
  try {
    const m = JSON.parse(localStorage.getItem(META) ?? 'null') as Meta | null;
    if (m && typeof m === 'object' && typeof m.synced === 'object' && m.synced) return { user: typeof m.user === 'string' ? m.user : null, synced: m.synced };
  } catch {
    /* fall through */
  }
  return { user: null, synced: {} };
}
const writeMeta = (m: Meta) => {
  try {
    localStorage.setItem(META, JSON.stringify(m));
  } catch {
    /* private mode */
  }
};

function localKeys(): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && SYNCED.test(k)) out.push(k);
    }
  } catch {
    /* storage unavailable */
  }
  return out;
}

async function api(method: 'GET' | 'POST', body?: unknown, keepalive = false): Promise<Record<string, string> | null> {
  const token = getToken();
  if (!token) return null;
  const res = await fetch(`${API_URL}/api/me/labs`, {
    method,
    keepalive,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(String(res.status));
  if (method === 'GET') return ((await res.json()) as { items?: Record<string, string> }).items ?? {};
  return {};
}

let timer: number | undefined;
let who: string | null = null;
let pushing = false;

/** Sends what changed on this device since the last sync. */
async function push(keepalive = false) {
  if (!who || pushing || getSession()?.username !== who) return; // never send one person's progress under another login
  const meta = readMeta();
  if (meta.user !== who) return;
  const items: Record<string, string> = {};
  const marks: Record<string, string> = {};
  for (const k of localKeys()) {
    const v = localStorage.getItem(k);
    if (v === null || fp(v) === meta.synced[k] || v.length > 250_000) continue;
    items[k] = v;
    marks[k] = fp(v);
  }
  if (!Object.keys(items).length) return;
  pushing = true;
  try {
    await api('POST', { items }, keepalive && JSON.stringify(items).length < 60_000);
    const m = readMeta();
    if (m.user === who) writeMeta({ user: m.user, synced: { ...m.synced, ...marks } });
  } catch {
    /* offline or the server is down: the next round tries again */
  } finally {
    pushing = false;
  }
}

const onHide = () => {
  if (document.visibilityState === 'hidden') void push(true);
};

/**
 * Call once per sign-in. Resolves when this browser holds the account's progress (or after a few seconds if the
 * server cannot be reached, so a slow server never locks anyone out of the labs).
 */
export async function startLabSync(username: string): Promise<void> {
  stopLabSync();
  const meta = readMeta();
  if (meta.user && meta.user !== username) {
    // Somebody else used this browser: their progress is theirs, not ours.
    for (const k of localKeys()) localStorage.removeItem(k);
    meta.synced = {};
  }
  meta.user = username;
  try {
    const remote = await Promise.race([
      api('GET'),
      new Promise<null>((r) => window.setTimeout(() => r(null), PULL_TIMEOUT_MS)),
    ]);
    if (remote) {
      for (const [k, v] of Object.entries(remote)) {
        if (!SYNCED.test(k) || typeof v !== 'string') continue;
        const local = localStorage.getItem(k);
        const dirty = local !== null && fp(local) !== meta.synced[k];
        // Changed on this device since the last sync: keep it, it will be pushed. Otherwise the server's copy wins.
        if (!dirty && local !== v) {
          try {
            localStorage.setItem(k, v);
          } catch {
            /* full */
          }
        }
        if (!dirty) meta.synced[k] = fp(v);
      }
    }
  } catch {
    /* unreachable: work from the browser's copy */
  }
  writeMeta(meta);
  who = username;
  timer = window.setInterval(() => void push(), PUSH_EVERY_MS);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onHide as () => void);
  void push();
}

export function stopLabSync() {
  if (who) void push(true); // last words
  window.clearInterval(timer);
  document.removeEventListener('visibilitychange', onHide);
  window.removeEventListener('pagehide', onHide as () => void);
  who = null;
}
