import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Machine, resume, runToEnd, type Env, type RunResult, type Snapshot } from './vm/machine';
import { listing, type DisMode, type Line } from './vm/disasm';
import { MEM_SIZE, hex2, hexa, REG_NAMES } from './vm/isa';
import type { Specimen } from './vm/specimens';
import type { MissionState } from './store';

export interface ConsoleLine {
  id: number;
  kind: 'in' | 'out' | 'err' | 'sys';
  text: string;
}

export interface BenchApi {
  spec: Specimen;
  env: Env;
  setEnv: (e: Partial<Env>) => void;
  /** The bench copy of the program: the original plus the player's own patches. */
  image: number[];
  patches: Record<string, number>;
  patch: (addr: number, byte: number | null) => void;
  clearPatches: () => void;
  machine: Machine;
  prev: Snapshot | null;
  started: boolean;
  status: string;
  breakpoints: Set<number>;
  toggleBp: (addr: number) => void;
  watches: number[];
  addWatch: (addr: number) => void;
  removeWatch: (addr: number) => void;
  step: () => void;
  next: () => void;
  cont: () => void;
  reset: () => void;
  console: ConsoleLine[];
  exec: (cmd: string) => void;
  sel: number | null;
  setSel: (a: number | null) => void;
  hover: number | null;
  setHover: (a: number | null) => void;
  mode: DisMode;
  setMode: (m: DisMode) => void;
  lines: Line[];
  /** address -> index into `lines` of the line that covers that byte */
  cover: Map<number, number>;
  /** The whole program run to the end against the current settings (what strace would show). */
  fullRun: RunResult;
  /** Bumps when a view should scroll to the selection. */
  jump: number;
  goto: (addr: number) => void;
  notes: Record<string, string>;
  setNote: (addr: number, text: string) => void;
  /** instruction addresses the machine has executed in this session */
  visited: Set<number>;
}

const num = (s: string | undefined): number | null => {
  if (!s) return null;
  const t = s.trim().toLowerCase();
  if (/^0x[0-9a-f]{1,2}$/.test(t)) return parseInt(t, 16);
  if (/^\d{1,3}$/.test(t)) return parseInt(t, 10) & 0xff;
  return null;
};

/** The whole state of one bench session: the machine, breakpoints, the player's patches and the shared selection. */
export function useBench(spec: Specimen, saved: MissionState, onSave: (patch: Partial<MissionState>) => void): BenchApi {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const env = saved.env ?? spec.defaultEnv;
  const patches = saved.patches;
  const notes = saved.notes;

  const image = useMemo(() => {
    const im = [...spec.image];
    for (const [a, v] of Object.entries(patches)) {
      const i = Number(a);
      if (i >= 0 && i < im.length) im[i] = v & 0xff;
    }
    return im;
  }, [spec, patches]);

  const machineRef = useRef<Machine | null>(null);
  const [prev, setPrev] = useState<Snapshot | null>(null);
  const [started, setStarted] = useState(false);
  const [status, setStatus] = useState('Ready. Nothing has run yet.');
  const [breakpoints, setBreakpoints] = useState<Set<number>>(() => new Set(saved.breakpoints));
  const [watches, setWatches] = useState<number[]>([]);
  const [con, setCon] = useState<ConsoleLine[]>([{ id: 0, kind: 'sys', text: 'gdb-ish bench. Type "help" for commands.' }]);
  const conId = useRef(1);
  const [sel, setSel] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [mode, setMode] = useState<DisMode>('linear');
  const [jump, setJump] = useState(0);
  const [visited, setVisited] = useState<Set<number>>(() => new Set());

  // (Re)build the machine when the program or the run settings change.
  if (!machineRef.current) machineRef.current = new Machine(image, env, spec.files);
  const machine = machineRef.current;
  const imageKey = image.join(',');
  const envKey = `${env.uid}|${env.hour}|${env.input}`;
  useEffect(() => {
    machine.image = image;
    machine.files = spec.files;
    machine.reset(env);
    setPrev(null);
    setStarted(false);
    setVisited(new Set());
    setStatus('Ready. Nothing has run yet.');
    force();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKey, envKey, spec]);

  useEffect(() => onSave({ breakpoints: [...breakpoints] }), [breakpoints]); // eslint-disable-line react-hooks/exhaustive-deps

  const log = useCallback((kind: ConsoleLine['kind'], text: string) => {
    setCon((c) => [...c.slice(-80), { id: conId.current++, kind, text }]);
  }, []);

  const describeStop = useCallback((reason: string, detail?: string) => {
    const m = machine;
    if (reason === 'halt') {
      const msg = m.fault ? `Fault: ${m.fault}` : `Program exited with code ${m.exitCode ?? 0}.`;
      setStatus(msg);
      log(m.fault ? 'err' : 'sys', msg);
    } else if (reason === 'breakpoint' || reason === 'watch') {
      const msg = reason === 'watch' ? `Watchpoint: ${detail}` : `Breakpoint hit at ${hexa(m.ip)}.`;
      setStatus(msg);
      log('sys', msg);
    } else if (reason === 'limit') {
      setStatus(detail ?? 'Stopped.');
      log('err', detail ?? 'Stopped.');
    } else {
      setStatus(`Stopped at ${hexa(m.ip)}.`);
    }
  }, [machine, log]);

  const noteVisit = useCallback((from: number[]) => {
    setVisited((v) => {
      const n = new Set(v);
      from.forEach((a) => n.add(a));
      return n;
    });
  }, []);

  const step = useCallback(() => {
    if (machine.halted) { setStatus('The program has ended. Reset to run it again.'); return; }
    setPrev(machine.snapshot());
    setStarted(true);
    const at = machine.ip;
    machine.step();
    noteVisit([at]);
    if (machine.halted) describeStop('halt'); else setStatus(`Stepped. Now at ${hexa(machine.ip)}.`);
    setSel(machine.halted ? at : machine.ip);
    force();
  }, [machine, describeStop, noteVisit]);

  const runWith = useCallback((until?: (m: Machine) => boolean) => {
    if (machine.halted) { setStatus('The program has ended. Reset to run it again.'); return; }
    setPrev(machine.snapshot());
    setStarted(true);
    const seen: number[] = [];
    const origStep = machine.step.bind(machine);
    machine.step = () => { seen.push(machine.ip); origStep(); };
    const r = resume(machine, { breakpoints, watches, until });
    machine.step = origStep;
    noteVisit(seen);
    describeStop(r.reason, r.detail);
    setSel(machine.halted ? seen[seen.length - 1] ?? null : machine.ip);
    force();
  }, [machine, breakpoints, watches, describeStop, noteVisit]);

  const next = useCallback(() => {
    // "next" steps over a call: run until we are back at the instruction after it.
    const op = machine.mem[machine.ip];
    if (op === 0x42) {
      const back = (machine.ip + 2) & 0xff;
      const sp = machine.sp;
      runWith((m) => m.ip === back && m.sp === sp);
    } else step();
  }, [machine, runWith, step]);

  const cont = useCallback(() => runWith(), [runWith]);

  const reset = useCallback(() => {
    machine.reset(env);
    setPrev(null);
    setStarted(false);
    setVisited(new Set());
    setStatus('Reset. Back at the first instruction.');
    log('sys', 'Program reset.');
    force();
  }, [machine, env, log]);

  const toggleBp = useCallback((addr: number) => {
    setBreakpoints((s) => {
      const n = new Set(s);
      if (n.has(addr)) n.delete(addr); else n.add(addr);
      return n;
    });
  }, []);
  const addWatch = useCallback((a: number) => setWatches((w) => (w.includes(a) ? w : [...w, a])), []);
  const removeWatch = useCallback((a: number) => setWatches((w) => w.filter((x) => x !== a)), []);

  const setEnv = useCallback((e: Partial<Env>) => {
    const n = { ...env, ...e };
    n.uid = Math.max(0, Math.min(255, Math.round(Number.isFinite(n.uid) ? n.uid : 0)));
    n.hour = Math.max(0, Math.min(23, Math.round(Number.isFinite(n.hour) ? n.hour : 0)));
    n.input = n.input.replace(/[^\x20-\x7e]/g, '').slice(0, 8);
    onSave({ env: n });
  }, [env, onSave]);

  const patch = useCallback((addr: number, byte: number | null) => {
    const p = { ...patches };
    if (byte === null || byte === spec.image[addr]) delete p[addr]; else p[addr] = byte & 0xff;
    onSave({ patches: p });
  }, [patches, spec, onSave]);
  const clearPatches = useCallback(() => onSave({ patches: {} }), [onSave]);

  const goto = useCallback((addr: number) => { setSel(addr); setJump((j) => j + 1); }, []);
  const setNote = useCallback((addr: number, text: string) => {
    const n = { ...notes };
    if (text.trim()) n[addr] = text.trim().slice(0, 80); else delete n[addr];
    onSave({ notes: n });
  }, [notes, onSave]);

  const lines = useMemo(() => listing(image, 0, spec.textEnd, mode, 0), [image, spec.textEnd, mode]);
  const cover = useMemo(() => {
    const c = new Map<number, number>();
    lines.forEach((l, i) => {
      const start = l.kind === 'insn' ? l.insn.addr : l.addr;
      const len = l.kind === 'insn' ? l.insn.len : l.bytes.length;
      for (let k = 0; k < len; k++) c.set(start + k, i);
    });
    return c;
  }, [lines]);

  const fullRun = useMemo(() => runToEnd(image, env, spec.files), [image, env, spec]);

  const exec = useCallback((raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    log('in', cmd);
    const [head = '', ...rest] = cmd.split(/\s+/);
    const h = head.toLowerCase();
    const arg = (i = 0) => rest[i];
    const addrArg = (i = 0): number | null => {
      const t = arg(i)?.toLowerCase();
      if (!t) return null;
      if (t.startsWith('$')) {
        const r = t.slice(1);
        const ri = REG_NAMES.indexOf(r as (typeof REG_NAMES)[number]);
        if (ri >= 0) return machine.regs[ri]!;
        if (r === 'sp') return machine.sp;
        if (r === 'ip' || r === 'pc') return machine.ip;
        return null;
      }
      return num(t);
    };
    if (h === 'help' || h === 'h' || h === '?') {
      ['break ADDR (b)      set a breakpoint', 'delete [ADDR] (d)   remove one, or all', 'step [N] (s, si)    run N instructions', 'next (n, ni)        step over a call', 'continue (c)        run to the next stop', 'x/Nxb ADDR          show N bytes of live memory', 'info registers (i r)', 'info break', 'watch ADDR          stop when that byte changes', 'unwatch ADDR', 'reset (run, r)      start again'].forEach((t) => log('out', t));
    } else if (h === 'b' || h === 'break' || h === 'br') {
      const a = addrArg();
      if (a === null) log('err', 'break: give an address, like "break 0x12"');
      else { setBreakpoints((s) => new Set(s).add(a)); log('out', `Breakpoint set at ${hexa(a)}.`); }
    } else if (h === 'd' || h === 'delete') {
      const a = addrArg();
      if (a === null) { setBreakpoints(new Set()); log('out', 'All breakpoints deleted.'); }
      else { setBreakpoints((s) => { const n = new Set(s); n.delete(a); return n; }); log('out', `Breakpoint at ${hexa(a)} deleted.`); }
    } else if (h === 's' || h === 'si' || h === 'step' || h === 'stepi') {
      const n = Math.min(500, Math.max(1, Number(arg()) || 1));
      for (let i = 0; i < n && !machine.halted; i++) step();
    } else if (h === 'n' || h === 'ni' || h === 'next') next();
    else if (h === 'c' || h === 'continue') cont();
    else if (h === 'r' || h === 'run' || h === 'reset') reset();
    else if (h.startsWith('x')) {
      const m = /^x(?:\/(\d+)?[xb]*)?$/.exec(h);
      const a = addrArg();
      if (!m || a === null) log('err', 'x: try "x/16xb 0xe0"');
      else {
        const n = Math.min(64, Number(m[1]) || 8);
        for (let off = 0; off < n; off += 8) {
          const row = Array.from({ length: Math.min(8, n - off) }, (_, k) => hex2(machine.mem[(a + off + k) & 0xff]!));
          log('out', `${hexa(a + off)}:  ${row.join(' ')}`);
        }
      }
    } else if (h === 'i' || h === 'info') {
      const w = (arg() ?? '').toLowerCase();
      if (w === 'r' || w === 'reg' || w === 'registers') {
        log('out', REG_NAMES.map((r, i) => `${r}=${hexa(machine.regs[i]!)}`).join('  '));
        log('out', `sp=${hexa(machine.sp)}  ip=${hexa(machine.ip)}  zf=${machine.zf ? 1 : 0}  cf=${machine.cf ? 1 : 0}`);
      } else if (w.startsWith('b')) {
        log('out', breakpoints.size ? [...breakpoints].sort((a, b) => a - b).map(hexa).join(', ') : 'No breakpoints.');
      } else log('err', 'info: try "info registers" or "info break"');
    } else if (h === 'watch') {
      const a = addrArg();
      if (a === null) log('err', 'watch: give an address, like "watch 0xe8"'); else { addWatch(a); log('out', `Watching ${hexa(a)}.`); }
    } else if (h === 'unwatch') {
      const a = addrArg();
      if (a === null) { setWatches([]); log('out', 'No watchpoints.'); } else { removeWatch(a); log('out', `Stopped watching ${hexa(a)}.`); }
    } else log('err', `Unknown command "${head}". Type "help".`);
  }, [machine, breakpoints, log, step, next, cont, reset, addWatch, removeWatch]);

  return {
    spec, env, setEnv, image, patches, patch, clearPatches, machine, prev, started, status, breakpoints, toggleBp, watches, addWatch, removeWatch,
    step, next, cont, reset, console: con, exec, sel, setSel, hover, setHover, mode, setMode, lines, cover, fullRun, jump, goto, notes, setNote, visited,
  };
}

export const MEM = MEM_SIZE;
