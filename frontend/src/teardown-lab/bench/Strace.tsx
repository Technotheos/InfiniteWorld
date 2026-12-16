import { useMemo, useState } from 'react';
import type { BenchApi } from '../useBench';
import type { RunResult } from '../vm/machine';
import { hexa } from '../vm/isa';

function Column({ title, run, other, b, tag }: { title: string; run: RunResult; other: RunResult | null; b: BenchApi; tag: string }) {
  const theirs = useMemo(() => new Set(other?.trace.map((e) => e.line) ?? []), [other]);
  return (
    <div className="td-trace">
      <h4 className="td-h">{title}</h4>
      <div className="td-tlog" role="list">
        {run.trace.map((e) => (
          <button
            key={e.n}
            role="listitem"
            className={`td-tline ${b.sel === e.at ? 'is-sel' : ''} ${other && !theirs.has(e.line) ? 'diff' : ''}`}
            title={`Made by the sys instruction at ${hexa(e.at)}. Click to see it in the disassembly.`}
            onClick={() => b.goto(e.at)}
            onMouseEnter={() => b.setHover(e.at)}
            onMouseLeave={() => b.setHover(null)}
          >
            <span className="td-dim">{String(e.n + 1).padStart(2, '0')}</span> {e.line} <span className="td-dim td-at">@{hexa(e.at)}</span>
          </button>
        ))}
        <div className="td-tend">+++ {run.fault ? `fault: ${run.fault}` : `exited with ${run.exitCode ?? 0}`} +++</div>
      </div>
      <div className="td-dim td-mono">{tag}: {run.steps} instructions, {run.trace.length} syscalls, {run.net.reduce((n, p) => n + p.data.length, 0)} bytes sent</div>
    </div>
  );
}

export function Strace({ b }: { b: BenchApi }) {
  const [pinned, setPinned] = useState<{ run: RunResult; label: string } | null>(null);
  const label = `uid ${b.env.uid}, hour ${b.env.hour}${b.spec.usesInput ? `, input "${b.env.input}"` : ''}`;
  return (
    <div className="td-tool">
      <div className="td-toolbar">
        <button className="td-btn sm" onClick={() => setPinned({ run: b.fullRun, label })}>Pin this run</button>
        {pinned && <button className="td-btn sm ghost" onClick={() => setPinned(null)}>Unpin</button>}
        <span className="td-dim td-toolbar-note">The trace follows the run settings above. Pin one run, change a setting, and the lines that differ light up.</span>
      </div>
      <div className={`td-traces ${pinned ? 'two' : ''}`}>
        {pinned && <Column title={`PINNED · ${pinned.label}`} run={pinned.run} other={b.fullRun} b={b} tag="pinned" />}
        <Column title={`${pinned ? 'NOW' : 'RUN'} · ${label}`} run={b.fullRun} other={pinned?.run ?? null} b={b} tag="run" />
      </div>
      {b.fullRun.screen && <pre className="td-screen" aria-label="What was printed">{b.fullRun.screen}</pre>}
    </div>
  );
}
