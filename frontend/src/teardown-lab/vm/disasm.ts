import { BY_OPCODE, MEM_SIZE, formLength, hex2, hexa, REG_NAMES, type OpInfo } from './isa';

export interface Insn {
  addr: number;
  len: number;
  bytes: number[];
  valid: boolean;
  mnemonic: string;
  operands: string;
  /** Jump or call target, when there is one. */
  target: number | null;
  /** A constant that could be an address (mov r, imm) or a fixed memory operand. */
  addrOperand: number | null;
  info: OpInfo | null;
}

const reg = (i: number) => REG_NAMES[i] ?? '?';

/** Decodes the instruction at `addr`. Bytes that are not an instruction become a one-byte `db`. */
export function decodeAt(mem: ArrayLike<number>, addr: number): Insn {
  const op = mem[addr] ?? 0;
  const info = BY_OPCODE[op];
  const bad = (): Insn => ({ addr, len: 1, bytes: [op], valid: false, mnemonic: 'db', operands: hexa(op), target: null, addrOperand: null, info: null });
  if (!info) return bad();
  const len = formLength(info.form);
  if (addr + len > MEM_SIZE) return bad();
  const bytes = Array.from({ length: len }, (_, i) => mem[addr + i] ?? 0);
  const x = bytes[1] ?? 0;
  const y = bytes[2] ?? 0;
  let operands = '';
  let target: number | null = null;
  let addrOperand: number | null = null;
  switch (info.form) {
    case 'none': break;
    case 'r': if (x > 3) return bad(); operands = reg(x); break;
    case 'r,i': if (x > 3) return bad(); operands = `${reg(x)}, ${hexa(y)}`; if (info.op === 0x01) addrOperand = y; break;
    case 'r,r': if (x > 3 || y > 3) return bad(); operands = `${reg(x)}, ${reg(y)}`; break;
    case 'r,[m]': if (x > 3) return bad(); operands = `${reg(x)}, [${hexa(y)}]`; addrOperand = y; break;
    case '[m],r': if (y > 3) return bad(); operands = `[${hexa(x)}], ${reg(y)}`; addrOperand = x; break;
    case 'r,[r]': if (x > 3 || y > 3) return bad(); operands = `${reg(x)}, [${reg(y)}]`; break;
    case '[r],r': if (x > 3 || y > 3) return bad(); operands = `[${reg(x)}], ${reg(y)}`; break;
    case 'addr': operands = hexa(x); target = x; break;
    case 'i': operands = hexa(x); break;
  }
  return { addr, len, bytes, valid: true, mnemonic: info.mnemonic, operands, target, addrOperand, info };
}

export type Line =
  | { kind: 'insn'; insn: Insn }
  | { kind: 'db'; addr: number; bytes: number[] };

export type DisMode = 'linear' | 'flow';

const FALLS_THROUGH = (i: Insn) => !(i.info && (i.info.op === 0x30 || i.info.op === 0x43 || i.info.op === 0xff));
const BRANCHES = new Set([0x31, 0x32, 0x33, 0x34]);

/** Addresses reachable from `entry` by following jumps and calls (what a "recursive" disassembler shows). */
export function reachable(mem: ArrayLike<number>, entry: number, end: number): Set<number> {
  const seen = new Set<number>();
  const work = [entry];
  while (work.length) {
    let a = work.pop()!;
    while (a >= 0 && a < end && !seen.has(a)) {
      const insn = decodeAt(mem, a);
      if (!insn.valid) break;
      seen.add(a);
      if (insn.target !== null && (insn.info!.op === 0x30 || insn.info!.op === 0x42 || BRANCHES.has(insn.info!.op))) work.push(insn.target);
      if (!FALLS_THROUGH(insn)) break;
      a += insn.len;
    }
  }
  return seen;
}

/** The text section as a list of lines, in one of two disassembly styles. */
export function listing(mem: ArrayLike<number>, start: number, end: number, mode: DisMode, entry = 0): Line[] {
  const lines: Line[] = [];
  if (mode === 'linear') {
    let a = start;
    while (a < end) {
      const insn = decodeAt(mem, a);
      lines.push({ kind: 'insn', insn });
      a += insn.len;
    }
    return lines;
  }
  const reach = reachable(mem, entry, end);
  let a = start;
  while (a < end) {
    if (reach.has(a)) {
      const insn = decodeAt(mem, a);
      lines.push({ kind: 'insn', insn });
      a += insn.len;
      continue;
    }
    const run: number[] = [];
    const from = a;
    while (a < end && !reach.has(a) && run.length < 4) run.push(mem[a++] ?? 0);
    lines.push({ kind: 'db', addr: from, bytes: run });
  }
  return lines;
}

/** Data section as rows of eight bytes. */
export function dataRows(mem: ArrayLike<number>, start: number, end: number): { addr: number; bytes: number[] }[] {
  const rows: { addr: number; bytes: number[] }[] = [];
  for (let a = start; a < end; a += 8) rows.push({ addr: a, bytes: Array.from({ length: Math.min(8, end - a) }, (_, i) => mem[a + i] ?? 0) });
  return rows;
}

/** If the bytes at `addr` start a printable string, returns it (for the "this constant points at text" comment). */
export function stringAt(mem: ArrayLike<number>, addr: number): string | null {
  let s = '';
  for (let i = 0; i < 24 && addr + i < MEM_SIZE; i++) {
    const b = mem[addr + i] ?? 0;
    if (b === 0) break;
    if (b === 10) s += '\\n';
    else if (b >= 32 && b < 127) s += String.fromCharCode(b);
    else return s.length >= 3 ? s : null;
  }
  return s.length >= 3 ? s : null;
}

export const asciiOf = (b: number) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.');
export { hex2, hexa };
