import { BY_OPCODE, HOSTS, MEM_SIZE, REG_NAMES, STACK_TOP, SYSCALLS, formLength, hexa } from './isa';

/** What the specimen is run against: who runs it, what time it is, what is typed. */
export interface Env {
  uid: number;
  hour: number;
  input: string;
}

export interface SysEvent {
  /** 0-based order among the program's system calls. */
  n: number;
  /** Address of the `sys` instruction that made the call. */
  at: number;
  /** Instruction count when it happened. */
  step: number;
  name: string;
  /** The strace-style line. */
  line: string;
  ret: number;
}

export interface OutChunk {
  fd: number;
  text: string;
}

export interface Snapshot {
  regs: number[];
  sp: number;
  ip: number;
  zf: boolean;
  cf: boolean;
  mem: Uint8Array;
}

const MAX_STR = 32;

/** strace shows buffers as C strings: printable as is, the rest escaped, long ones cut. */
export function fmtBuf(bytes: number[]): string {
  let s = '"';
  const shown = bytes.slice(0, MAX_STR);
  for (const b of shown) {
    if (b === 10) s += '\\n';
    else if (b === 0) s += '\\0';
    else if (b === 34) s += '\\"';
    else if (b >= 32 && b < 127) s += String.fromCharCode(b);
    else s += '\\x' + b.toString(16).padStart(2, '0');
  }
  s += '"';
  if (bytes.length > MAX_STR) s += '...';
  return s;
}

export class Machine {
  mem: Uint8Array;
  regs: number[];
  sp: number;
  ip: number;
  zf: boolean;
  cf: boolean;
  halted: boolean;
  exitCode: number | null;
  fault: string | null;
  steps: number;
  trace: SysEvent[];
  out: OutChunk[];
  net: { host: number; data: number[] }[];
  image: number[];
  env: Env;
  files: Record<string, string>;
  private inPos: number;
  private fds: Map<number, { path: string; pos: number }>;
  private nextFd: number;

  constructor(image: number[], env: Env, files: Record<string, string> = {}) {
    this.image = image;
    this.env = env;
    this.files = files;
    this.mem = new Uint8Array(MEM_SIZE);
    this.regs = [0, 0, 0, 0];
    this.sp = STACK_TOP;
    this.ip = 0;
    this.zf = false;
    this.cf = false;
    this.halted = false;
    this.exitCode = null;
    this.fault = null;
    this.steps = 0;
    this.trace = [];
    this.out = [];
    this.net = [];
    this.inPos = 0;
    this.fds = new Map();
    this.nextFd = 3;
    this.reset();
  }

  /** Back to the moment of launch (with the same image and environment). */
  reset(env?: Env): void {
    if (env) this.env = env;
    this.mem.fill(0);
    this.image.forEach((b, i) => { if (i < MEM_SIZE) this.mem[i] = b & 0xff; });
    this.regs = [0, 0, 0, 0];
    this.sp = STACK_TOP;
    this.ip = 0;
    this.zf = false;
    this.cf = false;
    this.halted = false;
    this.exitCode = null;
    this.fault = null;
    this.steps = 0;
    this.trace = [];
    this.out = [];
    this.net = [];
    this.inPos = 0;
    this.fds = new Map();
    this.nextFd = 3;
  }

  snapshot(): Snapshot {
    return { regs: [...this.regs], sp: this.sp, ip: this.ip, zf: this.zf, cf: this.cf, mem: this.mem.slice() };
  }

  get screen(): string {
    return this.out.map((o) => o.text).join('');
  }

  private die(why: string): void {
    this.halted = true;
    this.fault = why;
  }

  private setZ(v: number): number {
    const r = v & 0xff;
    this.zf = r === 0;
    return r;
  }

  private reg(i: number | undefined): number {
    if (i === undefined || i > 3) {
      this.die(`bad register ${i} at ${hexa(this.ip)}`);
      return 0;
    }
    return i;
  }

  private cstring(addr: number): string {
    let s = '';
    for (let i = 0; i < 40; i++) {
      const b = this.mem[(addr + i) & 0xff]!;
      if (b === 0) break;
      s += String.fromCharCode(b);
    }
    return s;
  }

  private bytesAt(addr: number, len: number): number[] {
    const r: number[] = [];
    for (let i = 0; i < len; i++) r.push(this.mem[(addr + i) & 0xff]!);
    return r;
  }

  /** Runs exactly one instruction. */
  step(): void {
    if (this.halted) return;
    const at = this.ip;
    const opcode = this.mem[at]!;
    const info = BY_OPCODE[opcode];
    if (!info) return this.die(`illegal instruction ${hexa(opcode)} at ${hexa(at)}`);
    const len = formLength(info.form);
    const x = this.mem[(at + 1) & 0xff]!;
    const y = this.mem[(at + 2) & 0xff]!;
    this.ip = (at + len) & 0xff;
    this.steps++;
    const R = this.regs;

    const alu = (kind: 'add' | 'sub', a: number, b: number): number => {
      if (kind === 'add') { this.cf = a + b > 255; return this.setZ(a + b); }
      this.cf = a < b;
      return this.setZ(a - b);
    };

    switch (opcode) {
      case 0x00: break;
      case 0x01: R[this.reg(x)] = y; break;
      case 0x02: R[this.reg(x)] = R[this.reg(y)]!; break;
      case 0x03: R[this.reg(x)] = this.mem[y]!; break;
      case 0x04: this.mem[x] = R[this.reg(y)]!; break;
      case 0x05: R[this.reg(x)] = this.mem[R[this.reg(y)]!]!; break;
      case 0x06: this.mem[R[this.reg(x)]!] = R[this.reg(y)]!; break;
      case 0x10: R[this.reg(x)] = alu('add', R[this.reg(x)]!, y); break;
      case 0x11: R[this.reg(x)] = alu('add', R[this.reg(x)]!, R[this.reg(y)]!); break;
      case 0x12: R[this.reg(x)] = alu('sub', R[this.reg(x)]!, y); break;
      case 0x13: R[this.reg(x)] = alu('sub', R[this.reg(x)]!, R[this.reg(y)]!); break;
      case 0x14: this.cf = false; R[this.reg(x)] = this.setZ(R[this.reg(x)]! ^ y); break;
      case 0x15: this.cf = false; R[this.reg(x)] = this.setZ(R[this.reg(x)]! ^ R[this.reg(y)]!); break;
      case 0x16: this.cf = false; R[this.reg(x)] = this.setZ(R[this.reg(x)]! & y); break;
      case 0x17: this.cf = false; R[this.reg(x)] = this.setZ(R[this.reg(x)]! | R[this.reg(y)]!); break;
      case 0x18: R[this.reg(x)] = this.setZ(R[this.reg(x)]! << (y & 7)); break;
      case 0x19: R[this.reg(x)] = this.setZ(R[this.reg(x)]! >> (y & 7)); break;
      case 0x1a: R[this.reg(x)] = this.setZ(R[this.reg(x)]! + 1); break;
      case 0x1b: R[this.reg(x)] = this.setZ(R[this.reg(x)]! - 1); break;
      case 0x1c: {
        const n = y & 7;
        const v = R[this.reg(x)]!;
        R[this.reg(x)] = this.setZ(((v << n) | (v >> (8 - n))) & 0xff);
        break;
      }
      case 0x20: alu('sub', R[this.reg(x)]!, y); break;
      case 0x21: alu('sub', R[this.reg(x)]!, R[this.reg(y)]!); break;
      case 0x30: this.ip = x; break;
      case 0x31: if (this.zf) this.ip = x; break;
      case 0x32: if (!this.zf) this.ip = x; break;
      case 0x33: if (this.cf) this.ip = x; break;
      case 0x34: if (!this.cf) this.ip = x; break;
      case 0x40: this.sp = (this.sp - 1) & 0xff; this.mem[this.sp] = R[this.reg(x)]!; break;
      case 0x41: R[this.reg(x)] = this.mem[this.sp]!; this.sp = (this.sp + 1) & 0xff; break;
      case 0x42: this.sp = (this.sp - 1) & 0xff; this.mem[this.sp] = this.ip; this.ip = x; break;
      case 0x43: this.ip = this.mem[this.sp]!; this.sp = (this.sp + 1) & 0xff; break;
      case 0x50: this.syscall(at); break;
      case 0xff: this.halted = true; if (this.exitCode === null) this.exitCode = 0; break;
      default: this.die(`unimplemented ${hexa(opcode)}`);
    }
  }

  private syscall(at: number): void {
    const R = this.regs;
    const num = R[0]!;
    const b = R[1]!, c = R[2]!, d = R[3]!;
    const def = SYSCALLS[num];
    let line = '';
    let ret = 0;
    const name = def ? def.name : `syscall_${num}`;

    switch (num) {
      case 1: { // read(fd, buf, len)
        let got: number[] = [];
        if (b === 0) {
          const bytes = Array.from(this.env.input, (ch) => ch.charCodeAt(0) & 0xff);
          got = bytes.slice(this.inPos, this.inPos + d);
          this.inPos += got.length;
        } else if (this.fds.has(b)) {
          const f = this.fds.get(b)!;
          const bytes = Array.from(this.files[f.path] ?? '', (ch) => ch.charCodeAt(0) & 0xff);
          got = bytes.slice(f.pos, f.pos + d);
          f.pos += got.length;
        } else {
          ret = 0xff;
        }
        if (ret !== 0xff) {
          got.forEach((v, i) => { this.mem[(c + i) & 0xff] = v; });
          ret = got.length;
        }
        line = `read(${b}, ${ret === 0xff ? hexa(c) : fmtBuf(got)}, ${d}) = ${ret === 0xff ? '-1 EBADF' : ret}`;
        break;
      }
      case 2: { // write(fd, buf, len)
        const data = this.bytesAt(c, d);
        if (b === 1 || b === 2) {
          this.out.push({ fd: b, text: data.map((v) => String.fromCharCode(v)).join('') });
          ret = d;
        } else ret = 0xff;
        line = `write(${b}, ${fmtBuf(data)}, ${d}) = ${ret === 0xff ? '-1 EBADF' : ret}`;
        break;
      }
      case 3: // exit(code)
        line = `exit(${b}) = ?`;
        this.exitCode = b;
        this.halted = true;
        break;
      case 4:
        ret = this.env.hour & 0xff;
        line = `time() = ${ret}`;
        break;
      case 5:
        ret = this.env.uid & 0xff;
        line = `getuid() = ${ret}`;
        break;
      case 6: { // open(path)
        const path = this.cstring(c);
        if (path in this.files) {
          ret = this.nextFd++;
          this.fds.set(ret, { path, pos: 0 });
          line = `open(${JSON.stringify(path)}) = ${ret}`;
        } else {
          ret = 0xff;
          line = `open(${JSON.stringify(path)}) = -1 ENOENT`;
        }
        break;
      }
      case 7: { // sendto(host, buf, len)
        const data = this.bytesAt(c, d);
        this.net.push({ host: b, data });
        ret = d;
        line = `sendto(${hexa(b)} <${HOSTS[b] ?? 'unknown host'}>, ${fmtBuf(data)}, ${d}) = ${ret}`;
        break;
      }
      default:
        ret = 0xff;
        line = `${name}(${b}, ${c}, ${d}) = -1 ENOSYS`;
    }
    if (num !== 3) R[0] = ret;
    this.trace.push({ n: this.trace.length, at, step: this.steps, name, line, ret });
  }
}

/* ---------------------------- running helpers ---------------------------- */

export interface RunResult {
  screen: string;
  exitCode: number | null;
  fault: string | null;
  steps: number;
  trace: SysEvent[];
  net: { host: number; data: number[] }[];
  out: OutChunk[];
}

export const STEP_LIMIT = 6000;

/** Runs a fresh copy of a program to the end (or to the step limit). */
export function runToEnd(image: number[], env: Env, files: Record<string, string>, limit = STEP_LIMIT): RunResult {
  const m = new Machine(image, env, files);
  while (!m.halted && m.steps < limit) m.step();
  if (!m.halted) m.fault = `step limit reached (${limit} instructions)`;
  return { screen: m.screen, exitCode: m.exitCode, fault: m.fault, steps: m.steps, trace: m.trace, net: m.net, out: m.out };
}

export type StopReason = 'breakpoint' | 'watch' | 'halt' | 'limit' | 'finished';

export interface ResumeOptions {
  breakpoints: Set<number>;
  watches: number[];
  limit?: number;
  /** Stop once this returns true (used by "next" to run over a call). */
  until?: (m: Machine) => boolean;
}

/** Runs until something worth stopping for. Always executes at least one instruction first. */
export function resume(m: Machine, opts: ResumeOptions): { reason: StopReason; detail?: string } {
  const limit = opts.limit ?? STEP_LIMIT;
  const start = m.steps;
  const watched = opts.watches.map((a) => m.mem[a & 0xff]!);
  while (!m.halted) {
    if (m.steps - start >= limit) return { reason: 'limit', detail: `stopped after ${limit} instructions` };
    m.step();
    if (m.halted) break;
    for (let i = 0; i < opts.watches.length; i++) {
      const a = opts.watches[i]! & 0xff;
      if (m.mem[a] !== watched[i]) {
        return { reason: 'watch', detail: `${hexa(a)} changed ${hexa(watched[i]!)} -> ${hexa(m.mem[a]!)}` };
      }
    }
    if (opts.breakpoints.has(m.ip)) return { reason: 'breakpoint', detail: `breakpoint at ${hexa(m.ip)}` };
    if (opts.until && opts.until(m)) return { reason: 'finished' };
  }
  return { reason: 'halt', detail: m.fault ?? `exited with code ${m.exitCode ?? 0}` };
}

export const regLabel = (i: number) => REG_NAMES[i] ?? '?';
