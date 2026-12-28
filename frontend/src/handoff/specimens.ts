/**
 * Evidence carried from one lab to another: bytes picked up in the Trace Lab, examined in the Teardown Bay.
 *
 * Kept in this browser under an iw.teardown.* key, so labSync carries it with the account. Whatever comes back
 * out of storage is treated as untrusted: it is checked field by field, and only ever shown as text.
 */
export const SPECIMEN_KEY = 'iw.teardown.imports.v1';
export const MAX_SPECIMENS = 8;
export const MAX_SPECIMEN_BYTES = 512;

export interface ImportedSpecimen {
  /** where it came from, e.g. "trace:ghost-memory/ev-hex". Sending it again replaces it. */
  id: string;
  label: string;
  /** address of the first byte */
  base: number;
  /** hex, two characters per byte, no spaces */
  hex: string;
}

export function cleanSpecimen(x: unknown): ImportedSpecimen | null {
  const s = x as Partial<ImportedSpecimen> | null;
  if (!s || typeof s.id !== 'string' || typeof s.label !== 'string' || typeof s.hex !== 'string') return null;
  if (!/^[a-z0-9:/_-]{1,100}$/i.test(s.id) || typeof s.base !== 'number' || !Number.isSafeInteger(s.base) || s.base < 0) return null;
  const hex = s.hex.toLowerCase();
  if (!/^(?:[0-9a-f]{2})+$/.test(hex) || hex.length > MAX_SPECIMEN_BYTES * 2) return null;
  return { id: s.id, label: s.label.slice(0, 80), base: s.base, hex };
}

export function loadSpecimens(): ImportedSpecimen[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SPECIMEN_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.map(cleanSpecimen).filter((s): s is ImportedSpecimen => s !== null).slice(0, MAX_SPECIMENS);
  } catch {
    return [];
  }
}

const save = (list: ImportedSpecimen[]) => {
  try {
    localStorage.setItem(SPECIMEN_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
};

/** Newest first. Returns false if the bytes are not usable or could not be saved. */
export function sendSpecimen(s: ImportedSpecimen): boolean {
  const clean = cleanSpecimen({ ...s, hex: s.hex.replace(/\s/g, '').slice(0, MAX_SPECIMEN_BYTES * 2) });
  if (!clean) return false;
  return save([clean, ...loadSpecimens().filter((o) => o.id !== clean.id)].slice(0, MAX_SPECIMENS));
}

export const removeSpecimen = (id: string): ImportedSpecimen[] => {
  const next = loadSpecimens().filter((s) => s.id !== id);
  save(next);
  return next;
};

export const bytesOf = (s: ImportedSpecimen): number[] => (s.hex.match(/../g) ?? []).map((h) => parseInt(h, 16));
