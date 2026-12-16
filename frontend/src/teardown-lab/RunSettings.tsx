import type { BenchApi } from './useBench';

/** Who runs the program, what time it is, and what is typed. Shared by every tool, so they always agree. */
export function RunSettings({ b }: { b: BenchApi }) {
  const e = b.env;
  return (
    <div className="td-settings" role="group" aria-label="Run settings">
      <span className="td-mono td-dim">RUN AS</span>
      <label className="td-field">
        <span>user id</span>
        <input className="td-input sm" type="number" min={0} max={255} value={e.uid} onChange={(ev) => b.setEnv({ uid: ev.target.valueAsNumber })} />
      </label>
      <label className="td-field">
        <span>hour (0-23)</span>
        <input className="td-input sm" type="number" min={0} max={23} value={e.hour} onChange={(ev) => b.setEnv({ hour: ev.target.valueAsNumber })} />
      </label>
      {b.spec.usesInput && (
        <label className="td-field grow">
          <span>typed input</span>
          <input className="td-input" value={e.input} maxLength={8} spellCheck={false} autoComplete="off" onChange={(ev) => b.setEnv({ input: ev.target.value })} />
        </label>
      )}
    </div>
  );
}
