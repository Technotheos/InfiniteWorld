import { useState } from 'react';
import { CheckCircle2, Lightbulb, XCircle } from 'lucide-react';
import { LAYERS, type Mission } from './missions';
import { judgeCondition, judgeInput, BACKUPD_CORRECT_EFFECT, BACKUPD_EFFECTS, HOURS, SAMPLE_UIDS, inHourWindow, type ConditionModel, type ConditionVerdict, type InputVerdict } from './verdict';
import { HINT_COST, xpFor, type MissionState } from './store';

interface Props {
  mission: Mission;
  state: MissionState;
  onChange: (p: Partial<MissionState>) => void;
  onSolved: () => void;
}

const num = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

function Reveal({ mission, justNow }: { mission: Mission; justNow: boolean }) {
  const layer = LAYERS.find((l) => l.id === mission.opens)!;
  return (
    <div className="td-reveal" role="status">
      <div className="td-kicker">{justNow ? 'LAYER UNLOCKED' : 'LAYER OPEN'} · {layer.label}</div>
      <p className="td-dim">{layer.about}</p>
      <ol className="td-ol">{mission.specimen.reveal.map((t, i) => <li key={i}>{t}</li>)}</ol>
    </div>
  );
}

export function Verdict({ mission, state, onChange, onSolved }: Props) {
  const spec = mission.specimen;
  const [guess, setGuess] = useState('');
  const [iv, setIv] = useState<InputVerdict | null>(null);
  const [model, setModel] = useState<ConditionModel>({ uidFrom: 0, uidTo: 255, hourFrom: 0, hourTo: 23, effect: '' });
  const [cv, setCv] = useState<ConditionVerdict | null>(null);
  const [justNow, setJustNow] = useState(false);
  const hintsShown = state.hintsUsed;

  const record = (pass: boolean) => {
    if (state.solved) return;
    if (pass) {
      onChange({ solved: true, xp: xpFor(state.wrong, state.hintsUsed) });
      setJustNow(true);
      onSolved();
    } else onChange({ wrong: state.wrong + 1 });
  };

  const submitInput = () => {
    const v = judgeInput(spec, guess);
    setIv(v);
    record(v.pass);
  };
  const submitCondition = () => {
    if (!model.effect) return;
    const v = judgeCondition(spec, model, BACKUPD_CORRECT_EFFECT);
    setCv(v);
    record(v.pass);
  };

  const hintBox = (
    <div className="td-hints">
      <div className="td-kicker">HINTS <span className="td-dim">each costs {HINT_COST} XP</span></div>
      {mission.hints.slice(0, hintsShown).map((h, i) => <p key={i} className="td-hint"><Lightbulb size={13} /> {h}</p>)}
      {!state.solved && hintsShown < mission.hints.length && (
        <button className="td-btn sm ghost" onClick={() => onChange({ hintsUsed: hintsShown + 1 })}>Show hint {hintsShown + 1} of {mission.hints.length}</button>
      )}
    </div>
  );

  return (
    <div className="td-grid2">
      <section className="td-card" aria-label="Submit your model">
        <div className="td-kicker">VERDICT · TEST YOUR MODEL</div>
        <p className="td-p">{mission.ask}</p>

        {mission.kind === 'input' ? (
          <form className="td-addrow" onSubmit={(e) => { e.preventDefault(); submitInput(); }}>
            <input className="td-input mono" value={guess} maxLength={12} spellCheck={false} autoComplete="off" placeholder="the accepted input" aria-label="Accepted input" onChange={(e) => setGuess(e.target.value)} />
            <button className="td-btn primary" type="submit">Replay</button>
          </form>
        ) : (
          <form className="td-model" onSubmit={(e) => { e.preventDefault(); submitCondition(); }}>
            <fieldset>
              <legend className="td-mono">WHO</legend>
              <label className="td-field"><span>user id from</span><input className="td-input sm" type="number" min={0} max={255} value={model.uidFrom} onChange={(e) => setModel({ ...model, uidFrom: num(e.target.value, 0, 255) })} /></label>
              <label className="td-field"><span>to</span><input className="td-input sm" type="number" min={0} max={255} value={model.uidTo} onChange={(e) => setModel({ ...model, uidTo: num(e.target.value, 0, 255) })} /></label>
            </fieldset>
            <fieldset>
              <legend className="td-mono">WHEN</legend>
              <label className="td-field"><span>hour from</span><input className="td-input sm" type="number" min={0} max={23} value={model.hourFrom} onChange={(e) => setModel({ ...model, hourFrom: num(e.target.value, 0, 23) })} /></label>
              <label className="td-field"><span>to</span><input className="td-input sm" type="number" min={0} max={23} value={model.hourTo} onChange={(e) => setModel({ ...model, hourTo: num(e.target.value, 0, 23) })} /></label>
              <span className="td-dim td-note">If "from" is larger than "to", the window wraps past midnight.</span>
            </fieldset>
            <fieldset>
              <legend className="td-mono">WHAT IT DOES THEN</legend>
              {BACKUPD_EFFECTS.map((e) => (
                <label key={e.id} className="td-radio"><input type="radio" name="effect" checked={model.effect === e.id} onChange={() => setModel({ ...model, effect: e.id })} /> {e.text}</label>
              ))}
            </fieldset>
            <button className="td-btn primary" type="submit" disabled={!model.effect}>Replay across {SAMPLE_UIDS.length * HOURS.length} situations</button>
          </form>
        )}

        {state.wrong > 0 && !state.solved && <p className="td-dim td-note">{state.wrong} wrong submission{state.wrong === 1 ? '' : 's'} so far.</p>}

        {mission.kind === 'input' && iv && (
          <div className={`td-result ${iv.pass ? 'ok' : 'no'}`} role="status">
            <div className="td-result-h">{iv.pass ? <CheckCircle2 size={16} /> : <XCircle size={16} />} {iv.pass ? 'The specimen accepted it.' : 'The specimen did not accept it.'}</div>
            <pre className="td-screen">{iv.run.screen || '(no output)'}</pre>
            <div className="td-dim td-mono">exit code {iv.run.exitCode ?? '-'} · {iv.run.steps} instructions · {iv.run.trace.length} syscalls</div>
            {!iv.pass && <p className="td-dim td-note">Replayed against the untouched specimen. Patches on your bench do not count.</p>}
          </div>
        )}

        {mission.kind === 'condition' && cv && (
          <div className={`td-result ${cv.pass ? 'ok' : 'no'}`} role="status">
            <div className="td-result-h">{cv.pass ? <CheckCircle2 size={16} /> : <XCircle size={16} />} {cv.pass ? 'Your model matches the specimen in every situation.' : `${cv.mismatches.length} of ${cv.checked} situations disagree${cv.effectOk ? '' : ', and the effect is wrong'}.`}</div>
            <Grid model={model} truth={cv.truth} />
            {cv.mismatches.slice(0, 4).map((m, i) => (
              <p key={i} className="td-dim td-note">user {m.uid}, hour {m.hour}: the specimen {m.actual ? 'sends data out' : 'stays quiet'}, your model says {m.predicted ? 'it does' : 'it does not'}.</p>
            ))}
            {cv.mismatches.length === 0 && !cv.effectOk && <p className="td-dim td-note">The trigger is right. Look again at what the program does once it fires (the syscall trace shows it).</p>}
          </div>
        )}
      </section>

      <section className="td-card" aria-label="Hints and layer">
        {state.solved ? (
          <>
            <div className="td-solved"><CheckCircle2 size={15} /> Solved · {state.xp} XP</div>
            <Reveal mission={mission} justNow={justNow} />
          </>
        ) : (
          <>
            {hintBox}
            <p className="td-note td-dim">Reward: {xpFor(state.wrong, state.hintsUsed)} XP now. Wrong submissions and hints lower it a little.</p>
          </>
        )}
        {state.solved && hintsShown > 0 && hintBox}
      </section>
    </div>
  );
}

/** The 168 situations: what the specimen really does, drawn over what the player predicted. */
function Grid({ model, truth }: { model: ConditionModel; truth: boolean[][] }) {
  return (
    <div className="td-grid" role="img" aria-label="Rows are user ids, columns are hours. Filled cells are where the specimen sends data out. A red outline marks a cell your model got wrong.">
      <div className="td-grid-row head"><span /> {HOURS.map((h) => <span key={h} className="td-dim">{h % 6 === 0 ? h : ''}</span>)}</div>
      {SAMPLE_UIDS.map((uid, r) => (
        <div key={uid} className="td-grid-row">
          <span className="td-dim td-mono">{uid}</span>
          {HOURS.map((h) => {
            const actual = truth[r]![h]!;
            const pred = uid >= model.uidFrom && uid <= model.uidTo && inHourWindow(h, model.hourFrom, model.hourTo);
            return <i key={h} className={`${actual ? 'hit' : ''} ${actual !== pred ? 'miss' : ''}`} title={`user ${uid}, hour ${h}: ${actual ? 'leaks' : 'quiet'}`} />;
          })}
        </div>
      ))}
      <div className="td-dim td-note">user id down, hour across</div>
    </div>
  );
}
