import { useState } from 'react';
import { bytesOf, loadSpecimens, removeSpecimen, type ImportedSpecimen } from '../handoff/specimens';
import { decodeAt } from './vm/disasm';
import { MEM_SIZE } from './vm/isa';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const h2 = (n: number) => n.toString(16).padStart(2, '0');

/** Hex dump, then the same bytes read as this bench's instruction set. */
function report(s: ImportedSpecimen): string {
  const bytes = bytesOf(s);
  const dump: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const row = bytes.slice(i, i + 16);
    const ascii = row.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    dump.push(`${(s.base + i).toString(16).padStart(8, '0')}  ${row.map(h2).join(' ').padEnd(47)}  ${ascii}`);
  }
  const mem = bytes.slice(0, MEM_SIZE);
  const code: string[] = [];
  for (let at = 0; at < mem.length; ) {
    const insn = decodeAt(mem, at);
    // an instruction cut off by the end of the sample is shown as a plain byte
    const whole = insn.valid && at + insn.len <= mem.length;
    code.push(whole ? `${h2(at)}  ${insn.mnemonic} ${insn.operands}` : `${h2(at)}  db ${h2(mem[at])}`);
    at += whole ? insn.len : 1;
  }
  return `${dump.join('\n')}\n\nread as bench instructions\n${code.join('\n')}`;
}

/**
 * The bytes came from outside this lab, so they are drawn inside a sandboxed frame with its own policy:
 * no scripts, no network, no access to this page.
 */
const frame = (s: ImportedSpecimen) =>
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` +
  `<body style="margin:0;padding:12px;background:#0d0b16;color:#d6d0c4"><pre style="margin:0;font:12px/1.6 ui-monospace,monospace">${esc(report(s))}</pre>`;

export function ImportedSpecimens() {
  const [list, setList] = useState(loadSpecimens);
  const [open, setOpen] = useState<string | null>(null);
  if (!list.length) return null;

  return (
    <section aria-label="Samples from other labs" style={{ marginTop: 32 }}>
      <div className="td-kicker">Samples from other labs</div>
      <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12 }}>
        {list.map((s) => (
          <li key={s.id}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button type="button" className="td-btn ghost" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
                {s.label}
              </button>
              <span className="td-dim td-mono">{s.hex.length / 2} bytes</span>
              <button type="button" className="td-btn ghost" aria-label={`Remove ${s.label}`} onClick={() => setList(removeSpecimen(s.id))}>
                Remove
              </button>
            </div>
            {open === s.id && (
              <iframe title={`Sample: ${s.label}`} sandbox="" srcDoc={frame(s)} style={{ width: '100%', height: 320, marginTop: 8, border: '1px solid rgba(233,184,114,.25)', borderRadius: 12 }} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
