import { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { BenchApi } from './useBench';
import { Disassembler } from './bench/Disassembler';
import { Debugger } from './bench/Debugger';
import { Strace } from './bench/Strace';
import { HexView } from './bench/HexView';
import { Manual } from './bench/Manual';
import { RunSettings } from './RunSettings';

type Tool = 'disasm' | 'debug' | 'strace' | 'hex';
const TOOLS: { id: Tool; label: string; sub: string }[] = [
  { id: 'disasm', label: 'DISASSEMBLER', sub: 'objdump' },
  { id: 'debug', label: 'DEBUGGER', sub: 'gdb' },
  { id: 'strace', label: 'SYSCALL TRACE', sub: 'strace' },
  { id: 'hex', label: 'HEX VIEW', sub: 'xxd' },
];

function useWide(q = '(min-width: 1180px)') {
  const [w, setW] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setW(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return w;
}

/** The tools for the binary domain. On a wide screen the disassembly stays beside whichever tool is open, so selections show in both. */
export function Bench({ b }: { b: BenchApi }) {
  const wide = useWide();
  const [tool, setTool] = useState<Tool>('debug');
  const [manual, setManual] = useState(false);
  const active: Tool = wide && tool === 'disasm' ? 'debug' : tool;
  const tabs = wide ? TOOLS.filter((t) => t.id !== 'disasm') : TOOLS;

  // Selecting something from another tool jumps to the disassembly on a narrow screen? No: stay put, the link shows on return.
  const body = (t: Tool) => (t === 'disasm' ? <Disassembler b={b} /> : t === 'debug' ? <Debugger b={b} /> : t === 'strace' ? <Strace b={b} /> : <HexView b={b} />);

  return (
    <div className="td-bench">
      <RunSettings b={b} />
      <div className="td-benchbar">
        <div className="td-tabs" role="tablist" aria-label="Bench tools">
          {tabs.map((t) => (
            <button key={t.id} role="tab" id={`td-tool-${t.id}`} aria-selected={active === t.id} aria-controls="td-toolpanel" className={`td-tab ${active === t.id ? 'on' : ''}`} onClick={() => setTool(t.id)}>
              {t.label} <span className="td-dim">{t.sub}</span>
            </button>
          ))}
        </div>
        <button className={`td-chip ${manual ? 'on' : ''}`} aria-pressed={manual} onClick={() => setManual((m) => !m)}><BookOpen size={12} /> Manual</button>
      </div>
      {manual ? <Manual /> : wide ? (
        <div className="td-split">
          <div className="td-pane"><div className="td-pane-h td-mono">DISASSEMBLER <span className="td-dim">objdump</span></div><Disassembler b={b} /></div>
          <div className="td-pane" role="tabpanel" id="td-toolpanel" aria-labelledby={`td-tool-${active}`}>{body(active)}</div>
        </div>
      ) : (
        <div className="td-pane" role="tabpanel" id="td-toolpanel" aria-labelledby={`td-tool-${active}`}>{body(active)}</div>
      )}
    </div>
  );
}
