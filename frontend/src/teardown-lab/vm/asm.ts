import { BY_OPCODE, OPS, REG_NAMES, formLength, type Form, type OpInfo } from './isa';

/**
 * A tiny assembler, used only to BUILD the specimens from readable source (the player never sees that
 * source: they get the bytes). Syntax, one statement per line:
 *
 *   label:            marks an address
 *   mov a, 5          registers a b c d; numbers are decimal, 0x.. hex, or 'x' for a character
 *   load a, [0x80]    fixed address        load a, [b]   address in a register
 *   jnz label         jumps take a label or a number
 *   db 1, 2, "text"   raw bytes (strings are NOT zero-ended unless you add 0)
 *   org 0x40          continue at this address (zero-filled gap)
 *   ; comment
 */
export interface Assembled {
  bytes: number[];
  labels: Record<string, number>;
}

const byForm = new Map<string, OpInfo>();
for (const o of OPS) byForm.set(`${o.mnemonic}|${o.form}`, o);

function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const regIndex = (t: string) => REG_NAMES.indexOf(t as (typeof REG_NAMES)[number]);

function num(t: string, labels: Record<string, number>, final: boolean): number {
  if (/^'.'$/.test(t)) return t.charCodeAt(1);
  if (/^-?\d+$/.test(t)) return parseInt(t, 10) & 0xff;
  if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t, 16) & 0xff;
  const m = /^([A-Za-z_]\w*)(?:\s*([+-])\s*(\d+))?$/.exec(t);
  if (m) {
    const base = labels[m[1]!];
    if (base === undefined) {
      if (final) throw new Error(`unknown label "${m[1]}"`);
      return 0;
    }
    return (base + (m[2] === '-' ? -1 : 1) * (m[3] ? parseInt(m[3], 10) : 0)) & 0xff;
  }
  throw new Error(`bad number "${t}"`);
}

/** Classifies an operand: register, [memory], or a number/label. */
function kind(t: string): 'r' | '[r]' | '[m]' | 'n' {
  if (regIndex(t) >= 0) return 'r';
  const m = /^\[(.+)\]$/.exec(t);
  if (m) return regIndex(m[1]!.trim()) >= 0 ? '[r]' : '[m]';
  return 'n';
}

function pickForm(mn: string, args: string[]): { info: OpInfo; ops: string[] } {
  const ks = args.map(kind);
  const sig = ks.join(',');
  const table: Record<string, Form> = {
    '': 'none', r: 'r', 'r,n': 'r,i', 'r,r': 'r,r', 'r,[m]': 'r,[m]', '[m],r': '[m],r', 'r,[r]': 'r,[r]', '[r],r': '[r],r', n: 'addr',
  };
  let form = table[sig];
  if (mn === 'sys' || mn === 'nop' || mn === 'ret' || mn === 'hlt') form = 'none';
  if (!form) throw new Error(`cannot use "${mn} ${args.join(', ')}"`);
  const info = byForm.get(`${mn}|${form}`);
  if (!info) throw new Error(`no such instruction: ${mn} ${args.join(', ')}`);
  return { info, ops: args.map((a) => a.replace(/^\[|\]$/g, '').trim()) };
}

export function assemble(src: string): Assembled {
  const lines = src.split('\n').map((l) => l.replace(/;.*$/, '').trim()).filter(Boolean);
  const labels: Record<string, number> = {};
  let bytes: number[] = [];

  for (const pass of [1, 2]) {
    bytes = [];
    for (const raw of lines) {
      let line = raw;
      const lm = /^([A-Za-z_]\w*):\s*(.*)$/.exec(line);
      if (lm) {
        if (pass === 1) labels[lm[1]!] = bytes.length;
        line = lm[2]!;
        if (!line) continue;
      }
      const sp = line.search(/\s/);
      const mn = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
      const rest = sp < 0 ? '' : line.slice(sp + 1);
      const args = splitArgs(rest);
      try {
        if (mn === 'org') {
          const to = num(args[0]!, labels, true);
          while (bytes.length < to) bytes.push(0);
          continue;
        }
        if (mn === 'db') {
          for (const a of args) {
            if (/^".*"$/.test(a)) for (const ch of a.slice(1, -1).replace(/\\n/g, '\n')) bytes.push(ch.charCodeAt(0));
            else bytes.push(num(a, labels, pass === 2));
          }
          continue;
        }
        const { info, ops } = pickForm(mn, args);
        const n = (t: string) => num(t, labels, pass === 2);
        const out: number[] = [info.op];
        switch (info.form) {
          case 'none': break;
          case 'r': out.push(regIndex(ops[0]!)); break;
          case 'r,i': out.push(regIndex(ops[0]!), n(ops[1]!)); break;
          case 'r,r': out.push(regIndex(ops[0]!), regIndex(ops[1]!)); break;
          case 'r,[m]': out.push(regIndex(ops[0]!), n(ops[1]!)); break;
          case '[m],r': out.push(n(ops[0]!), regIndex(ops[1]!)); break;
          case 'r,[r]': out.push(regIndex(ops[0]!), regIndex(ops[1]!)); break;
          case '[r],r': out.push(regIndex(ops[0]!), regIndex(ops[1]!)); break;
          case 'addr': out.push(n(ops[0]!)); break;
          case 'i': out.push(n(ops[0]!)); break;
        }
        if (out.length !== formLength(info.form)) throw new Error('internal length mismatch');
        bytes.push(...out);
      } catch (e) {
        throw new Error(`asm: "${raw}": ${(e as Error).message}`);
      }
    }
  }
  return { bytes, labels };
}

export { BY_OPCODE };
