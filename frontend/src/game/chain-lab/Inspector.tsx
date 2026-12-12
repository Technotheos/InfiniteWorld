import { AlertTriangle, Check, X } from 'lucide-react';
import type { Mission, Tone } from './missions';
import { arriveAt, stepIndexAt, techOf, type EStep } from './timeline';
import { FOCUS } from './ui';

/* ========================================================================== */
/*  Wire inspector: the decoded call, the state it touched, the checks it ran */
/* ========================================================================== */

export const toneText: Record<Tone, string> = {
  ok: 'text-[#5eead4]',
  bad: 'text-[#ff8a7a]',
  warn: 'text-[#e9b872]',
};

const kindDot = (k: EStep['kind'], blocked: boolean) =>
  blocked ? 'bg-[#5eead4]' : k === 'ok' ? 'bg-[#e9b872]' : k === 'sig' ? 'bg-[#9b8cff]' : 'bg-[#ff5d4a]';

export function Inspector({
  mission,
  steps,
  t,
  metrics,
  onSelect,
}: {
  mission: Mission;
  steps: EStep[];
  t: number;
  metrics: Record<string, number>;
  onSelect: (i: number) => void;
}) {
  const idx = stepIndexAt(steps.length, t);
  const step = steps[idx];
  const tech = techOf(step);
  const holds = mission.invariant.holds(metrics);
  const started = t > 0.4;

  return (
    <section
      className="mt-4 rounded-2xl border border-white/10 bg-[#0d0b16]/75 backdrop-blur-md overflow-hidden"
      aria-label="Wire inspector"
    >
      {/* Invariant strip: the property the whole replay is about */}
      <div
        className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 border-b text-xs ${
          !started
            ? 'border-white/10 bg-white/[0.03]'
            : holds
              ? 'border-[#5eead4]/25 bg-[#5eead4]/[0.06]'
              : 'border-[#ff5d4a]/30 bg-[#ff5d4a]/[0.08]'
        }`}
      >
        <div className="min-w-0">
          <span className="text-[10px] font-mono tracking-[0.2em] text-[#a49fb0]">INVARIANT · {mission.invariant.name.toUpperCase()}</span>
          <div className="font-mono text-[12px] text-[#eee9dc] mt-0.5 break-words">{mission.invariant.expr}</div>
        </div>
        <span
          role="status"
          className={`shrink-0 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
            !started
              ? 'border-white/10 text-[#a49fb0]'
              : holds
                ? 'border-[#5eead4]/40 text-[#5eead4]'
                : 'border-[#ff5d4a]/50 text-[#ff8a7a]'
          }`}
        >
          {!started ? 'Not yet tested' : holds ? 'Holds' : 'Violated'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-5">
        {/* Step list */}
        <ol className="sm:col-span-2 p-2 sm:border-r border-white/10 max-h-[260px] overflow-y-auto" aria-label="Replay steps">
          {steps.map((s, i) => {
            const landed = t >= arriveAt(i);
            const active = i === idx;
            return (
              <li key={`${s.title}-${i}`}>
                <button
                  onClick={() => onSelect(i)}
                  aria-current={active ? 'step' : undefined}
                  className={`w-full flex items-start gap-2.5 text-left rounded-lg px-2.5 py-1.5 transition ${FOCUS} ${
                    active ? 'bg-[#e9b872]/10' : 'hover:bg-white/5'
                  }`}
                >
                  <span className="mt-1.5 flex flex-col items-center gap-0.5 shrink-0">
                    <span className={`block w-2 h-2 rounded-full ${kindDot(s.kind, s.blocked)} ${landed || active ? '' : 'opacity-30'}`} />
                  </span>
                  <span className="min-w-0">
                    <span className={`block text-[12px] leading-snug ${active ? 'text-[#f5dcb4] font-semibold' : landed ? 'text-[#d8d3df]' : 'text-[#7c778a]'}`}>
                      <span className="tabular-nums text-[#5b576a] mr-1.5">{i + 1}</span>
                      {s.title}
                    </span>
                    <span className="block font-mono text-[10px] text-[#7c778a] truncate">
                      {s.from} → {s.to}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        {/* Detail */}
        <div className="sm:col-span-3 p-4 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] font-mono tracking-[0.2em] text-[#a49fb0]">
              STEP {idx + 1} · {step.blocked ? 'BLOCKED BY YOUR PATCH' : step.kind === 'bad' ? 'ATTACK' : step.kind === 'sig' ? 'ATTESTATION' : 'HONEST'}
            </div>
          </div>

          {tech?.call && (
            <pre className="font-mono text-[11.5px] leading-relaxed text-[#c8f7ef] bg-black/50 border border-white/10 rounded-lg px-3 py-2 whitespace-pre-wrap break-words">
              {tech.call}
            </pre>
          )}

          {tech?.rows && tech.rows.length > 0 && (
            <dl className="space-y-1">
              {tech.rows.map((r) => (
                <div key={r.k} className="grid grid-cols-5 gap-3 text-[11.5px] border-t border-white/5 pt-1">
                  <dt className="col-span-2 font-mono text-[#a49fb0] break-words">{r.k}</dt>
                  <dd className={`col-span-3 font-mono break-words ${r.tone ? toneText[r.tone] : 'text-[#d8d3df]'}`}>{r.v}</dd>
                </div>
              ))}
            </dl>
          )}

          {tech?.checks && tech.checks.length > 0 && (
            <div>
              <div className="text-[10px] font-mono tracking-[0.2em] text-[#a49fb0] mb-1">CHECKS</div>
              <ul className="space-y-1">
                {tech.checks.map((c) => {
                  const kind = c.skipped ? 'skipped' : c.pass ? 'pass' : 'fail';
                  return (
                    <li key={c.label} className="flex items-start gap-2 text-[11.5px]">
                      <span
                        className={`mt-0.5 shrink-0 ${kind === 'pass' ? 'text-[#5eead4]' : kind === 'fail' ? 'text-[#ff8a7a]' : 'text-[#e9b872]'}`}
                      >
                        {kind === 'pass' ? <Check size={13} /> : kind === 'fail' ? <X size={13} /> : <AlertTriangle size={13} />}
                      </span>
                      <span className={`font-mono ${kind === 'pass' ? 'text-[#d8d3df]' : kind === 'fail' ? 'text-[#ffc9c2]' : 'text-[#f5dcb4]'}`}>
                        {c.label}
                        {kind === 'skipped' && <span className="text-[#e9b872]"> · never run</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {!tech && <p className="text-xs text-[#a49fb0]">No decoded data for this step.</p>}
        </div>
      </div>
    </section>
  );
}
