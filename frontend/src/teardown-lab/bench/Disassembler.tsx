import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import type { BenchApi } from '../useBench';
import { asciiOf, dataRows, stringAt } from '../vm/disasm';
import { hex2, hexa } from '../vm/isa';
import { inSpan, spanOf } from './util';

export function Disassembler({ b }: { b: BenchApi }) {
  const rows = useRef<Record<number, HTMLElement | null>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const ipSpan = spanOf(b, b.machine.halted ? null : b.machine.ip);
  const selSpan = spanOf(b, b.sel);
  const hovSpan = spanOf(b, b.hover);

  // Scroll to the selection when it was chosen somewhere else (hex view, trace, a jump target).
  useEffect(() => {
    if (b.sel === null) return;
    const i = b.cover.get(b.sel);
    if (i !== undefined) rows.current[i]?.scrollIntoView({ block: 'nearest' });
  }, [b.jump]); // eslint-disable-line react-hooks/exhaustive-deps

  const dataStart = b.spec.textEnd;
  const data = dataRows(b.image, dataStart, b.spec.image.length);

  return (
    <div className="td-tool">
      <div className="td-toolbar" role="group" aria-label="Disassembly style">
        <button className={`td-chip ${b.mode === 'linear' ? 'on' : ''}`} aria-pressed={b.mode === 'linear'} onClick={() => b.setMode('linear')} title="Decode every byte in order, like objdump">Linear sweep</button>
        <button className={`td-chip ${b.mode === 'flow' ? 'on' : ''}`} aria-pressed={b.mode === 'flow'} onClick={() => b.setMode('flow')} title="Only decode what can be reached by following jumps, like IDA or Ghidra">Follow flow</button>
        <span className="td-dim td-toolbar-note">click a dot to set a breakpoint · click an address or byte to link views</span>
      </div>
      <div className="td-dis" role="table" aria-label="Disassembly">
        <div className="td-sec">.text · {hexa(0)} to {hexa(dataStart - 1)} · entry {hexa(0)}</div>
        {b.lines.map((l, i) => {
          if (l.kind === 'db') {
            const hot = inSpan(selSpan, l.addr);
            return (
              <div key={i} ref={(el) => { rows.current[i] = el; }} className={`td-row db ${hot ? 'is-sel' : ''}`} onMouseEnter={() => b.setHover(l.addr)} onMouseLeave={() => b.setHover(null)}>
                <span className="td-gut" />
                <button className="td-addr" onClick={() => b.setSel(l.addr)}>{hexa(l.addr)}</button>
                <span className="td-bytes">{l.bytes.map(hex2).join(' ')}</span>
                <span className="td-ins"><span className="td-mn">db</span> {l.bytes.map(hexa).join(', ')}</span>
                <span className="td-cm">; not reachable code</span>
              </div>
            );
          }
          const x = l.insn;
          const isIp = ipSpan?.start === x.addr;
          const isSel = selSpan?.start === x.addr;
          const isHov = hovSpan?.start === x.addr;
          const bp = b.breakpoints.has(x.addr);
          const note = b.notes[x.addr];
          const pointsAtData = x.info?.op === 0x01 && x.addrOperand !== null && x.addrOperand >= dataStart && x.addrOperand < b.spec.image.length;
          const str = pointsAtData ? stringAt(b.image, x.addrOperand!) : null;
          const cm = note ?? (str ? `→ "${str}"` : pointsAtData ? `→ .data ${hexa(x.addrOperand!)}` : '');
          return (
            <div
              key={i}
              ref={(el) => { rows.current[i] = el; }}
              className={`td-row ${isIp ? 'is-ip' : ''} ${isSel ? 'is-sel' : ''} ${isHov ? 'is-hover' : ''} ${b.visited.has(x.addr) ? 'is-seen' : ''} ${x.valid ? '' : 'bad'}`}
              onMouseEnter={() => b.setHover(x.addr)}
              onMouseLeave={() => b.setHover(null)}
            >
              <button className={`td-gut ${bp ? 'bp' : ''}`} aria-label={`${bp ? 'Remove' : 'Set'} breakpoint at ${hexa(x.addr)}`} aria-pressed={bp} onClick={() => b.toggleBp(x.addr)}>
                <span />
              </button>
              <button className="td-addr" onClick={() => b.setSel(x.addr)}>{isIp ? '▶ ' : ''}{hexa(x.addr)}</button>
              <span className="td-bytes">{x.bytes.map(hex2).join(' ')}</span>
              <span className="td-ins">
                <span className="td-mn">{x.mnemonic}</span>{' '}
                {x.target !== null ? (
                  <button className="td-target" title={`Go to ${hexa(x.target)}`} onClick={() => b.goto(x.target!)}>{x.operands}</button>
                ) : (
                  <span className="td-ops">{x.operands}</span>
                )}
              </span>
              {editing === x.addr ? (
                <input
                  className="td-note-input"
                  autoFocus
                  value={draft}
                  maxLength={80}
                  aria-label={`Note for ${hexa(x.addr)}`}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => { b.setNote(x.addr, draft); setEditing(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setDraft(note ?? ''); setEditing(null); } }}
                />
              ) : (
                <button className={`td-cm ${note ? 'note' : ''}`} title="Add a note" aria-label={`Edit note for ${hexa(x.addr)}`} onClick={() => { setDraft(note ?? ''); setEditing(x.addr); }}>
                  {cm ? `; ${cm}` : <Pencil size={11} className="td-pencil" />}
                </button>
              )}
            </div>
          );
        })}
        <div className="td-sec">.data · {hexa(dataStart)} to {hexa(b.spec.image.length - 1)}</div>
        {data.map((r) => (
          <div key={r.addr} className={`td-row db ${inSpan(selSpan, r.addr) || r.bytes.some((_, k) => inSpan(selSpan, r.addr + k)) ? 'is-sel' : ''}`}>
            <span className="td-gut" />
            <button className="td-addr" onClick={() => b.setSel(r.addr)}>{hexa(r.addr)}</button>
            <span className="td-bytes wide">
              {r.bytes.map((v, k) => (
                <button key={k} className={`td-b ${inSpan(selSpan, r.addr + k) ? 'is-sel' : ''}`} onClick={() => b.setSel(r.addr + k)}>{hex2(v)}</button>
              ))}
            </span>
            <span className="td-ins td-dim">|{r.bytes.map(asciiOf).join('')}|</span>
          </div>
        ))}
      </div>
    </div>
  );
}
