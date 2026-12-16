import { useState } from 'react';
import type { BenchApi } from '../useBench';
import { asciiOf } from '../vm/disasm';
import { hex2, hexa } from '../vm/isa';
import { inSpan, regionOf, spanOf } from './util';

export function HexView({ b }: { b: BenchApi }) {
  const [live, setLive] = useState(false);
  const [draft, setDraft] = useState('');
  const mem: ArrayLike<number> = live ? b.machine.mem : [...b.image, ...new Array(256 - b.image.length).fill(0)];
  const ipSpan = spanOf(b, b.machine.halted ? null : b.machine.ip);
  const selSpan = spanOf(b, b.sel);
  const hovSpan = spanOf(b, b.hover);
  const canPatch = b.sel !== null && b.sel < b.spec.image.length;
  const patched = (a: number) => String(a) in b.patches;

  const apply = () => {
    if (b.sel === null || !/^[0-9a-f]{1,2}$/i.test(draft)) return;
    b.patch(b.sel, parseInt(draft, 16));
    setDraft('');
  };

  return (
    <div className="td-tool">
      <div className="td-toolbar" role="group" aria-label="Which bytes to show">
        <button className={`td-chip ${!live ? 'on' : ''}`} aria-pressed={!live} onClick={() => setLive(false)} title="The file as shipped, plus your patches">File image</button>
        <button className={`td-chip ${live ? 'on' : ''}`} aria-pressed={live} onClick={() => setLive(true)} title="The machine's memory right now">Live memory</button>
        <span className="td-dim td-toolbar-note">
          <i className="td-key text" /> code <i className="td-key data" /> data <i className="td-key io" /> input / scratch <i className="td-key stack" /> stack
        </span>
      </div>
      <div className="td-hex" role="grid" aria-label="Hex view">
        <div className="td-hexrow head"><span className="td-hexaddr" />{Array.from({ length: 16 }, (_, i) => <span key={i} className="td-hexh">{i.toString(16)}</span>)}</div>
        {Array.from({ length: 16 }, (_, r) => (
          <div key={r} className="td-hexrow">
            <span className="td-hexaddr">{hex2(r * 16)}</span>
            {Array.from({ length: 16 }, (_, c) => {
              const a = r * 16 + c;
              const v = mem[a] ?? 0;
              const changed = live && b.prev !== null && b.prev.mem[a] !== v;
              return (
                <button
                  key={c}
                  className={`td-hb ${regionOf(b, a)} ${inSpan(ipSpan, a) ? 'is-ip' : ''} ${inSpan(selSpan, a) ? 'is-sel' : ''} ${inSpan(hovSpan, a) ? 'is-hover' : ''} ${changed ? 'chg' : ''} ${patched(a) ? 'patched' : ''} ${v === 0 ? 'zero' : ''}`}
                  aria-label={`${hexa(a)} = ${hexa(v)}`}
                  onClick={() => b.setSel(a)}
                  onDoubleClick={() => { if (a < b.spec.textEnd) b.goto(a); }}
                  onMouseEnter={() => b.setHover(a)}
                  onMouseLeave={() => b.setHover(null)}
                >{hex2(v)}</button>
              );
            })}
            <span className="td-hexascii" aria-hidden>{Array.from({ length: 16 }, (_, c) => asciiOf(mem[r * 16 + c] ?? 0)).join('')}</span>
          </div>
        ))}
      </div>
      <div className="td-patch">
        {b.sel === null ? (
          <span className="td-dim">Click a byte to link it with the disassembly. Select a byte of the file to patch it.</span>
        ) : (
          <>
            <span className="td-mono">{hexa(b.sel)} = {hexa(mem[b.sel] ?? 0)}</span>
            {canPatch ? (
              <>
                <input className="td-input sm" value={draft} maxLength={2} placeholder="hex" aria-label="New byte value in hex" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} />
                <button className="td-btn sm" onClick={apply} disabled={!/^[0-9a-f]{1,2}$/i.test(draft)}>Patch</button>
                {patched(b.sel) && <button className="td-btn sm ghost" onClick={() => b.patch(b.sel!, null)}>Restore</button>}
              </>
            ) : (
              <span className="td-dim">outside the file, so it cannot be patched</span>
            )}
          </>
        )}
        {Object.keys(b.patches).length > 0 && <button className="td-btn sm ghost" onClick={b.clearPatches}>Undo all patches ({Object.keys(b.patches).length})</button>}
      </div>
      <p className="td-note">Patching changes your bench copy only. The Verdict always replays the untouched specimen.</p>
    </div>
  );
}
