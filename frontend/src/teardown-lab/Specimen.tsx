import { useState } from 'react';
import { Play } from 'lucide-react';
import { LayerStack } from './Layers';
import { LAYERS, type Mission } from './missions';
import type { BenchApi } from './useBench';
import { runToEnd, type RunResult } from './vm/machine';
import { RunSettings } from './RunSettings';
import { hexa } from './vm/isa';

interface Props {
  mission: Mission;
  b: BenchApi;
  open: Record<string, boolean>;
  reduce: boolean;
  onBench: () => void;
}

interface Past {
  id: number;
  label: string;
  run: RunResult;
}

/** The thing under study, treated as a sealed box first: run it, and see only what the outside world sees. */
export function Specimen({ mission, b, open, reduce, onBench }: Props) {
  const spec = mission.specimen;
  const [past, setPast] = useState<Past[]>([]);
  const [n, setN] = useState(1);

  const run = () => {
    // Always the pristine file: the black box is what was shipped, not your patched copy.
    const r = runToEnd(spec.image, b.env, spec.files);
    const label = `uid ${b.env.uid}, hour ${b.env.hour}${spec.usesInput ? `, input "${b.env.input}"` : ''}`;
    setPast((p) => [{ id: n, label, run: r }, ...p].slice(0, 6));
    setN(n + 1);
  };

  return (
    <div className="td-grid2">
      <section className="td-card" aria-label="Case file">
        <div className="td-kicker">CASE FILE · MISSION {mission.n}</div>
        <h2 className="td-h2">{mission.title}</h2>
        {mission.brief.map((p, i) => <p key={i} className="td-p">{p}</p>)}
        <div className="td-ask"><span className="td-mono">YOUR TASK</span> {mission.ask}</div>
        <dl className="td-meta">
          <div><dt>file</dt><dd>{spec.file}</dd></div>
          <div><dt>size</dt><dd>{spec.image.length} bytes</dd></div>
          <div><dt>.text</dt><dd>{hexa(0)} to {hexa(spec.textEnd - 1)}</dd></div>
          <div><dt>.data</dt><dd>{hexa(spec.textEnd)} to {hexa(spec.image.length - 1)}</dd></div>
          <div><dt>source</dt><dd className="td-sealed">none (sealed)</dd></div>
        </dl>
        <div className="td-cta">
          <button className="td-btn primary" onClick={onBench}>Take it to the bench</button>
        </div>
      </section>

      <section className="td-card" aria-label="Layers">
        <div className="td-kicker">LAYERS</div>
        <div className="td-layerview">
          <LayerStack gap={open.core ? 40 : 30} size={170} lit={open} flow={!reduce} float={!reduce} />
          <ul className="td-layerlist">
            {LAYERS.map((l) => (
              <li key={l.id} className={open[l.id] ? 'open' : ''}>
                <span className="td-mono">{l.label}</span>
                <span className="td-dim">{open[l.id] ? l.about : 'sealed'}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="td-note">The shell is always open. Prove your model of the program and the next layer opens.</p>
      </section>

      <section className="td-card wide" aria-label="Black box">
        <div className="td-kicker">BLACK BOX <span className="td-dim">what the outside world sees</span></div>
        <RunSettings b={b} />
        <div className="td-cta">
          <button className="td-btn" onClick={run}><Play size={14} /> Run {spec.file}</button>
          <span className="td-dim">No tools yet. Just inputs and outputs.</span>
        </div>
        {past.length === 0 ? (
          <p className="td-dim td-p">Nothing run yet. Try it.</p>
        ) : (
          <ol className="td-past">
            {past.map((p) => (
              <li key={p.id}>
                <div className="td-dim td-mono">#{p.id} · {p.label}</div>
                <pre className="td-screen">{p.run.screen || '(no output)'}</pre>
                <div className={`td-mono ${p.run.fault ? 'td-bad' : 'td-dim'}`}>{p.run.fault ? `fault: ${p.run.fault}` : `exit code ${p.run.exitCode ?? 0}`}</div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
