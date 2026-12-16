import { OPS, SYSCALLS, REG_NAMES, hexa } from '../vm/isa';

const FORM: Record<string, string> = { none: '', r: 'r', 'r,i': 'r, imm', 'r,r': 'r, r', 'r,[m]': 'r, [addr]', '[m],r': '[addr], r', 'r,[r]': 'r, [r]', '[r],r': '[r], r', addr: 'addr', i: 'imm' };

export function Manual() {
  return (
    <div className="td-manual">
      <p className="td-note">
        TM-8: four 8-bit registers ({REG_NAMES.join(' ')}), 256 bytes of memory, a stack that grows down from 0xff, and two flags: ZF (last result was zero) and CF (carry, or "below" after a compare). Code is at the bottom, the input arrives at 0xe0.
      </p>
      <h4 className="td-h">INSTRUCTIONS</h4>
      <div className="td-man">
        {OPS.map((o) => (
          <div key={`${o.op}${o.mnemonic}${o.form}`} className="td-man-row">
            <span className="td-dim td-mono">{hexa(o.op)}</span>
            <span className="td-mono"><span className="td-mn">{o.mnemonic}</span> {FORM[o.form]}</span>
            <span>{o.doc}</span>
          </div>
        ))}
      </div>
      <h4 className="td-h">SYSTEM CALLS <span className="td-dim">number in a</span></h4>
      <div className="td-man">
        {Object.entries(SYSCALLS).map(([n, s]) => (
          <div key={n} className="td-man-row">
            <span className="td-dim td-mono">{n}</span>
            <span className="td-mono"><span className="td-mn">{s.name}</span></span>
            <span>{s.doc}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
