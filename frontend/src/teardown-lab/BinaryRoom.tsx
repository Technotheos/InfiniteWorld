import { useCallback, useMemo, useState } from 'react';
import { ArrowLeft, Lock, CheckCircle2 } from 'lucide-react';
import { LAYERS, MISSIONS, type LayerId, type Mission } from './missions';
import { emptyMission, totalXp, type MissionState, type TeardownState } from './store';
import { useBench } from './useBench';
import { Specimen } from './Specimen';
import { Bench } from './Bench';
import { Notebook } from './Notebook';
import { Verdict } from './Verdict';

type Part = 'specimen' | 'bench' | 'notebook' | 'verdict';
const PARTS: { id: Part; label: string; n: string }[] = [
  { id: 'specimen', label: 'SPECIMEN', n: '1' },
  { id: 'bench', label: 'BENCH', n: '2' },
  { id: 'notebook', label: 'NOTEBOOK', n: '3' },
  { id: 'verdict', label: 'VERDICT', n: '4' },
];

interface Props {
  state: TeardownState;
  update: (missionId: string, patch: Partial<MissionState>) => void;
  reduce: boolean;
  onBack: () => void;
}

export const isUnlocked = (state: TeardownState, idx: number) => idx === 0 || Boolean(state.binary[MISSIONS[idx - 1]!.id]?.solved);

/** Layers that are open: the shell always, each other one once the mission that opens it is solved. */
export function openLayers(state: TeardownState): Record<LayerId, boolean> {
  const o: Record<LayerId, boolean> = { shell: true, logic: false, memory: false, core: false };
  for (const m of MISSIONS) if (state.binary[m.id]?.solved) o[m.opens] = true;
  return o;
}

function Workspace({ mission, state, update, reduce, open, part, setPart, onSolvedNext }: {
  mission: Mission; state: TeardownState; update: Props['update']; reduce: boolean; open: Record<LayerId, boolean>; part: Part; setPart: (p: Part) => void; onSolvedNext: () => void;
}) {
  const ms = state.binary[mission.id] ?? emptyMission();
  const onSave = useCallback((p: Partial<MissionState>) => update(mission.id, p), [update, mission.id]);
  const bench = useBench(mission.specimen, ms, onSave);
  void onSolvedNext;
  return (
    <>
      <div className="td-parts" role="tablist" aria-label="The four parts of a room">
        {PARTS.map((p) => (
          <button key={p.id} role="tab" aria-selected={part === p.id} aria-controls="td-part-panel" id={`td-part-${p.id}`} className={`td-part-tab ${part === p.id ? 'on' : ''}`} onClick={() => setPart(p.id)}>
            <span className="td-dim">{p.n}</span> {p.label}
          </button>
        ))}
      </div>
      <div id="td-part-panel" role="tabpanel" aria-labelledby={`td-part-${part}`} className="td-partbody">
        {part === 'specimen' && <Specimen mission={mission} b={bench} open={open} reduce={reduce} onBench={() => setPart('bench')} />}
        {part === 'bench' && <Bench b={bench} />}
        {part === 'notebook' && <Notebook state={ms} b={bench} onChange={onSave} onBench={() => setPart('bench')} />}
        {part === 'verdict' && <Verdict mission={mission} state={ms} onChange={onSave} onSolved={() => undefined} />}
      </div>
    </>
  );
}

/** SPECIMEN 01 · BINARY. */
export function BinaryRoom({ state, update, reduce, onBack }: Props) {
  const firstOpen = useMemo(() => {
    const i = MISSIONS.findIndex((m) => !state.binary[m.id]?.solved);
    return MISSIONS[i === -1 ? 0 : i]!.id;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [missionId, setMissionId] = useState<Mission['id']>(firstOpen);
  const [part, setPart] = useState<Part>('specimen');
  const mission = MISSIONS.find((m) => m.id === missionId)!;
  const open = openLayers(state);
  const xp = totalXp(state);

  const pick = (m: Mission, idx: number) => {
    if (!isUnlocked(state, idx)) return;
    setMissionId(m.id);
    setPart('specimen');
  };

  return (
    <div className="td-room">
      <div className="td-roombar">
        <button className="td-back" onClick={onBack} aria-label="Back to the rack"><ArrowLeft size={16} /> RACK</button>
        <div className="td-roomtitle">
          <span className="td-mono td-gold">SPECIMEN 01 · BINARY</span>
          <span className="td-dim td-mono">{xp} XP · {LAYERS.filter((l) => open[l.id]).length} of 4 layers open</span>
        </div>
        <nav className="td-missions" aria-label="Missions">
          {MISSIONS.map((m, i) => {
            const locked = !isUnlocked(state, i);
            const done = state.binary[m.id]?.solved;
            return (
              <button key={m.id} className={`td-mission ${m.id === missionId ? 'on' : ''} ${done ? 'done' : ''}`} disabled={locked} aria-current={m.id === missionId ? 'true' : undefined} onClick={() => pick(m, i)} title={locked ? 'Solve the previous mission first' : m.tagline}>
                {locked ? <Lock size={12} /> : done ? <CheckCircle2 size={12} /> : <span className="td-dim">{m.n}</span>} <span>{m.title}</span>
              </button>
            );
          })}
        </nav>
      </div>
      <Workspace key={mission.id} mission={mission} state={state} update={update} reduce={reduce} open={open} part={part} setPart={setPart} onSolvedNext={() => undefined} />
    </div>
  );
}
