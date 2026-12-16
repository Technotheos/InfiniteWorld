import type { BenchApi } from '../useBench';

/** The bytes that belong together with `addr`: the whole instruction when it is code, else just the byte. */
export function spanOf(b: BenchApi, addr: number | null): { start: number; len: number } | null {
  if (addr === null) return null;
  const i = b.cover.get(addr);
  if (i !== undefined) {
    const l = b.lines[i]!;
    return l.kind === 'insn' ? { start: l.insn.addr, len: l.insn.len } : { start: l.addr, len: l.bytes.length };
  }
  return { start: addr, len: 1 };
}

export const inSpan = (s: { start: number; len: number } | null, a: number) => Boolean(s && a >= s.start && a < s.start + s.len);

/** What a stretch of memory is, by address: drives the colours in the hex view. */
export function regionOf(b: BenchApi, a: number): 'text' | 'data' | 'free' | 'io' | 'stack' {
  if (a < b.spec.textEnd) return 'text';
  if (a < b.spec.image.length) return 'data';
  if (a >= 0xf0) return 'stack';
  if (a >= 0xe0) return 'io';
  return 'free';
}
