import { useState } from "react";
import { ArrowLeft, MessageCircle, Check } from "lucide-react";
import { NeuralBackdrop } from "./NeuralBackdrop";
import { LESSONS, type Quiz } from "./lessons";
import { Embo, useMascot, type Pose } from "../mascot";
import { UserAvatar } from "../components/Avatar";
import "./ai-lab.css";

const KEY = "iw.ai.path"; // synced to the account by labSync
type Done = Record<string, boolean[]>;
const load = (): Done => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { return {}; } };

export function AILab({ username, onLeave, onDiscuss }: { username: string; onLeave: () => void; onDiscuss: () => void }) {
  const mascot = useMascot();
  const [done, setDone] = useState(load);
  const [id, setId] = useState(() => LESSONS.find((l) => !load()[l.id]?.every(Boolean))?.id ?? LESSONS[0].id);
  const [hint, setHint] = useState(0);
  const [say, setSay] = useState("Guess first, even if you’re unsure. A wrong guess sticks better than no guess.");
  const [pose, setPose] = useState<Pose>("wave");
  const [picks, setPicks] = useState<Record<string, number>>({});
  const L = LESSONS.find((l) => l.id === id)!, st = done[id] ?? [false, false, false];
  const coach = (text: string, p: Pose = "idle") => { setSay(text); setPose(p); };
  const mark = (i: number, text: string) => {
    setDone((d) => {
      if (d[id]?.[i]) return d;
      const row = [0, 1, 2].map((k) => k === i || !!d[id]?.[k]), next = { ...d, [id]: row };
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
      coach(text, "cheer");
      if (row.every(Boolean)) mascot.react("cheer", `${L.title}: done!`);
      return next;
    });
  };
  const open = (next: string) => { setId(next); setHint(0); coach("New topic! Take a guess before you touch anything."); };

  const ask = (quiz: Quiz, step: 0 | 2) => {
    const key = `${id}${step}`, p = picks[key];
    return <>
      <p>{quiz.q}</p>
      <div className="ail-row">{quiz.options.map((o, i) => <button key={o} className={`ail-btn ${p === i ? "on" : ""}`} onClick={() => {
        setPicks((s) => ({ ...s, [key]: i }));
        const right = i === quiz.answer;
        if (step === 0) mark(0, right ? "Good instinct. Now test it below." : "Interesting guess. Test it below and see.");
        else if (right) mark(2, "Yes! You’ve got it.");
        else coach("Not quite. Play with the experiment again, then retry.", "sad");
      }}>{o}</button>)}</div>
      {p !== undefined && (step === 0 || p === quiz.answer) && <p className="ail-why">{p === quiz.answer ? "Right. " : "Not this time. "}{quiz.why}</p>}
    </>;
  };

  return (
    <div className="ail">
      <NeuralBackdrop />
      <div className="ail-wrap">
        <div className="ail-top">
          <button className="ail-btn" onClick={onLeave}><ArrowLeft size={14} /> Back</button>
          <button className="ail-btn" onClick={onDiscuss}><MessageCircle size={14} /> Discuss</button>
          <span className="ail-me"><UserAvatar name={username} size={26} />{username}</span>
        </div>
        <h1 className="ail-title">Intelligence, taken apart.</h1>
        <p className="ail-sub">Guess, experiment, then prove it. {LESSONS.filter((l) => done[l.id]?.every(Boolean)).length} of {LESSONS.length} topics mastered.</p>
        <div className="ail-layout">
          <nav className="ail-path" aria-label="Learning path">
            {LESSONS.map((l, i) => { const n = done[l.id]?.filter(Boolean).length ?? 0; return (
              <button key={l.id} className={l.id === id ? "on" : ""} aria-current={l.id === id} onClick={() => open(l.id)}>
                <i>{n === 3 ? <Check size={14} /> : i + 1}</i><span>{l.title}<small>{n}/3 steps</small></span>
              </button>); })}
          </nav>
          <main key={id}>
            <h2>{L.title}</h2>
            <p className="ail-idea">{L.idea}</p>
            <section className="ail-card"><h3>Guess {st[0] && <Check size={14} />}</h3>{ask(L.guess, 0)}</section>
            <section className="ail-card"><h3>Experiment {st[1] && <Check size={14} />}</h3>
              <L.Demo onGoal={() => mark(1, "Goal reached! Now prove you know why.")} />
              {L.math && <details><summary>Show the math</summary><pre className="ail-code">{L.math}</pre></details>}
            </section>
            <section className="ail-card"><h3>Prove it {st[2] && <Check size={14} />}</h3>{ask(L.check, 2)}</section>
          </main>
          <aside className="ail-coach" aria-live="polite">
            <Embo pose={pose} />
            <p>{say}</p>
            <button className="ail-btn" disabled={hint >= L.hints.length} onClick={() => { coach(L.hints[hint], "surprised"); setHint(hint + 1); }}>
              {hint >= L.hints.length ? "No more hints" : `Hint ${hint + 1} of ${L.hints.length}`}
            </button>
          </aside>
        </div>
      </div>
    </div>
  );
}
