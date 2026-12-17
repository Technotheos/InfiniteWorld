import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, StepForward, SkipForward, X } from 'lucide-react';
import type { BenchApi } from '../useBench';
import { decodeAt } from '../vm/disasm';
import { REG_NAMES, hex2, hexa } from '../vm/isa';

function RegCell({ name, value, before }: { name: string; value: number; before: number | undefined }) {
  const changed = before !== undefined && before !== value;
  return (
    <div className={`td-reg ${changed ? 'chg' : ''}`}>
      <span className="td-reg-n">{name}</span>
      <span className="td-reg-v">{hexa(value)}</span>
      <span className="td-reg-d">{value}{value >= 32 && value < 127 ? ` '${String.fromCharCode(value)}'` : ''}</span>
    </div>
  );
}

export function Debugger({ b }: { b: BenchApi }) {
  const m = b.machine;
  const [cmd, setCmd] = useState('');
  const [memAt, setMemAt] = useState('e0');
  const logRef = useRef<HTMLDivElement>(null);
  const hist = useRef<string[]>([]);
  const hpos = useRef(0);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [b.console.length]);

  const here = decodeAt(m.mem, m.ip);
  const base = Math.max(0, Math.min(0xc0, parseInt(memAt, 16) || 0)) & 0xf8;
  const stack: number[] = [];
  for (let a = m.sp; a <= 0xff && stack.length < 8; a++) stack.push(a);
  const submit = () => {
    if (!cmd.trim()) return;
    hist.current.push(cmd);
    hpos.current = hist.current.length;
    b.exec(cmd);
    setCmd('');
  };

  return (
    <div className="td-tool">
      <div className="td-toolbar" role="group" aria-label="Run controls">
        <button className="td-btn sm" onClick={b.step} title="Run one instruction"><StepForward size={13} /> Step</button>
        <button className="td-btn sm" onClick={b.next} title="Run one instruction, treating a call as one step"><SkipForward size={13} /> Next</button>
        <button className="td-btn sm primary" onClick={b.cont} title="Run until a breakpoint, a watchpoint or the end"><Play size={13} /> Continue</button>
        <button className="td-btn sm ghost" onClick={b.reset} title="Start over"><RotateCcw size={13} /> Reset</button>
      </div>
      <div className={`td-status ${m.fault ? 'err' : ''}`} role="status">
        <span className="td-mono">{m.halted ? 'ENDED' : b.started ? 'PAUSED' : 'READY'}</span> {b.status}
      </div>
      <div className="td-dbg">
        <section className="td-panel" aria-label="Registers">
          <h4 className="td-h">REGISTERS</h4>
          <div className="td-regs">
            {REG_NAMES.map((r, i) => <RegCell key={r} name={r} value={m.regs[i]!} before={b.prev?.regs[i]} />)}
            <RegCell name="sp" value={m.sp} before={b.prev?.sp} />
            <RegCell name="ip" value={m.ip} before={b.prev?.ip} />
          </div>
          <div className="td-flags">
            <span className={`td-flag ${m.zf ? 'on' : ''} ${b.prev && b.prev.zf !== m.zf ? 'chg' : ''}`}>ZF {m.zf ? 1 : 0}</span>
            <span className={`td-flag ${m.cf ? 'on' : ''} ${b.prev && b.prev.cf !== m.cf ? 'chg' : ''}`}>CF {m.cf ? 1 : 0}</span>
            <span className="td-dim td-mono">steps {m.steps}</span>
          </div>
          <div className="td-next td-mono" title="The instruction about to run">next ▸ <span className="td-mn">{here.mnemonic}</span> {here.operands}</div>
        </section>
        <section className="td-panel" aria-label="Stack">
          <h4 className="td-h">STACK <span className="td-dim">grows down from 0xff</span></h4>
          {stack.length === 0 ? <div className="td-dim">empty</div> : stack.map((a, i) => (
            <div key={a} className={`td-srow ${i === 0 ? 'top' : ''}`}><span className="td-dim">{hexa(a)}</span><span>{hexa(m.mem[a]!)}</span>{i === 0 && <span className="td-dim">← sp</span>}</div>
          ))}
        </section>
        <section className="td-panel wide" aria-label="Memory">
          <h4 className="td-h">MEMORY <span className="td-dim">live</span></h4>
          <div className="td-toolbar">
            {[['code', '00'], ['.data', hex2(b.spec.textEnd & 0xf8)], ['input', 'e0'], ['stack', 'f0']].map(([l, a]) => (
              <button key={l} className={`td-chip ${memAt.toLowerCase() === a ? 'on' : ''}`} onClick={() => setMemAt(a!)}>{l}</button>
            ))}
            <label className="td-dim">at 0x<input className="td-input sm" value={memAt} maxLength={2} onChange={(e) => setMemAt(e.target.value)} aria-label="Memory address in hex" /></label>
          </div>
          <div className="td-mem">
            {Array.from({ length: 8 }, (_, r) => (
              <div key={r} className="td-memrow">
                <span className="td-dim">{hex2(base + r * 8)}</span>
                {Array.from({ length: 8 }, (_, c) => {
                  const a = base + r * 8 + c;
                  const v = m.mem[a]!;
                  const chg = b.prev !== null && b.prev.mem[a] !== v;
                  return (
                    <button key={c} className={`td-mb ${chg ? 'chg' : ''} ${b.watches.includes(a) ? 'watch' : ''} ${v === 0 ? 'zero' : ''}`} title={`${hexa(a)} · click to ${b.watches.includes(a) ? 'stop watching' : 'watch'}`} onClick={() => (b.watches.includes(a) ? b.removeWatch(a) : b.addWatch(a))}>{hex2(v)}</button>
                  );
                })}
                <span className="td-dim td-ascii">{Array.from({ length: 8 }, (_, c) => { const v = m.mem[base + r * 8 + c]!; return v >= 32 && v < 127 ? String.fromCharCode(v) : '.'; }).join('')}</span>
              </div>
            ))}
          </div>
          <div className="td-dim td-note">Click a byte to watch it: Continue stops when it changes.</div>
        </section>
        <section className="td-panel wide" aria-label="Breakpoints and watchpoints">
          <h4 className="td-h">PROBES</h4>
          <div className="td-chips">
            {b.breakpoints.size === 0 && b.watches.length === 0 && <span className="td-dim">None. Click a dot in the disassembly to set a breakpoint.</span>}
            {[...b.breakpoints].sort((x, y) => x - y).map((a) => (
              <span key={`b${a}`} className="td-probe"><button onClick={() => b.goto(a)}>● {hexa(a)}</button><button aria-label={`Remove breakpoint ${hexa(a)}`} onClick={() => b.toggleBp(a)}><X size={11} /></button></span>
            ))}
            {b.watches.map((a) => (
              <span key={`w${a}`} className="td-probe watch"><button onClick={() => b.setSel(a)}>◆ {hexa(a)}</button><button aria-label={`Stop watching ${hexa(a)}`} onClick={() => b.removeWatch(a)}><X size={11} /></button></span>
            ))}
          </div>
        </section>
      </div>
      <div className="td-con" aria-label="Debugger console">
        <div className="td-conlog" ref={logRef} role="log">
          {b.console.map((l) => <div key={l.id} className={`td-cl ${l.kind}`}>{l.kind === 'in' ? '(tdb) ' : ''}{l.text}</div>)}
        </div>
        <form className="td-conin" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <span className="td-mono">(tdb)</span>
          <input
            className="td-input"
            value={cmd}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-label="Debugger command"
            placeholder="break 0x12 · step · continue · x/8xb 0xe0 · help"
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && hist.current.length) { hpos.current = Math.max(0, hpos.current - 1); setCmd(hist.current[hpos.current] ?? ''); e.preventDefault(); }
              if (e.key === 'ArrowDown' && hist.current.length) { hpos.current = Math.min(hist.current.length, hpos.current + 1); setCmd(hist.current[hpos.current] ?? ''); e.preventDefault(); }
            }}
          />
        </form>
      </div>
    </div>
  );
}
