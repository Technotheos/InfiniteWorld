import { useMemo, useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { Mission } from './missions';
import { toneText } from './Inspector';
import { FOCUS } from './ui';

/* ========================================================================== */
/*  Experiment bench: flip the vulnerable condition and watch the outcome     */
/* ========================================================================== */

export function Bench({ mission }: { mission: Mission }) {
  const { bench } = mission;
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(bench.controls.map((c) => [c.id, c.initial])),
  );
  const result = useMemo(() => bench.run(vals), [bench, vals]);
  const ok = result.verdict.tone === 'ok';

  return (
    <section className="mt-4 rounded-2xl border border-white/10 bg-[#0d0b16]/75 backdrop-blur-md p-4 sm:p-5" aria-label={bench.title}>
      <div className="text-[10px] font-mono tracking-[0.2em] text-[#9b8cff]">EXPERIMENT BENCH</div>
      <h4 className="text-sm font-semibold mt-1">{bench.title}</h4>
      <p className="text-xs text-[#a49fb0] mt-1 leading-relaxed">{bench.intro}</p>

      <div className="mt-4 space-y-3">
        {bench.controls.map((c) => (
          <div key={c.id}>
            <div className="text-[11px] text-[#a49fb0] mb-1.5" id={`bench-${mission.id}-${c.id}`}>
              {c.label}
            </div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby={`bench-${mission.id}-${c.id}`}>
              {c.options.map((o) => {
                const on = vals[c.id] === o.v;
                return (
                  <button
                    key={o.v}
                    role="radio"
                    aria-checked={on}
                    onClick={() => setVals((v) => ({ ...v, [c.id]: o.v }))}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-mono transition ${FOCUS} ${
                      on ? 'border-[#e9b872] bg-[#e9b872]/10 text-[#f5dcb4]' : 'border-white/10 text-[#a49fb0] hover:text-[#eee9dc] hover:bg-white/5'
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <dl className="mt-4 space-y-1">
        {result.rows.map((r) => (
          <div key={r.k} className="grid grid-cols-5 gap-3 text-[11.5px] border-t border-white/5 pt-1">
            <dt className="col-span-2 font-mono text-[#a49fb0] break-words">{r.k}</dt>
            <dd className={`col-span-3 font-mono break-words ${r.tone ? toneText[r.tone] : 'text-[#d8d3df]'}`}>{r.v}</dd>
          </div>
        ))}
      </dl>

      <p
        role="status"
        className={`mt-3 flex items-start gap-2 text-sm leading-relaxed rounded-xl border px-3 py-2 ${
          ok ? 'border-[#5eead4]/40 bg-[#5eead4]/10 text-[#c8f7ef]' : 'border-[#ff5d4a]/40 bg-[#ff5d4a]/10 text-[#ffc9c2]'
        }`}
      >
        <span className="mt-0.5 shrink-0">{ok ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}</span>
        {result.verdict.text}
      </p>
    </section>
  );
}
