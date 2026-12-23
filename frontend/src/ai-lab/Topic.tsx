import { useState } from "react";
import { useMascot } from "../mascot";
import type { Lesson, Quiz } from "./lessons";

function Ask({ quiz }: { quiz: Quiz }) {
  const [pick, setPick] = useState<number | null>(null);
  return <>
    <p className="ail-p">{quiz.q}</p>
    <div className="ail-row">{quiz.options.map((o, i) => <button key={o} className={`ail-btn ${pick === i ? "on" : ""}`} onClick={() => setPick(i)}>{o}</button>)}</div>
    {pick !== null && <p className="ail-p">{pick === quiz.answer ? `Right. ${quiz.why}` : "Not yet. Try the experiment, then pick again."}</p>}
  </>;
}

/** One topic: guess and theory on the left, live experiment on the right. */
export function Topic({ lesson: L }: { lesson: Lesson }) {
  const mascot = useMascot();
  const [hint, setHint] = useState(0);
  const [won, setWon] = useState(false);
  const askEmbo = () => { if (mascot.hidden) mascot.setHidden(false); mascot.say(L.hints[hint % L.hints.length], 9000); setHint(hint + 1); };
  const goal = () => { if (!won) { setWon(true); mascot.react("cheer", "Goal reached!"); } };
  return (
    <div className="ail-grid">
      <div className="ail-card">
        <h3>{L.title}</h3>
        <p className="ail-p">{L.idea}</p>
        <h3>Guess first</h3><Ask quiz={L.guess} />
        {L.math && <><h3>The math</h3><pre className="ail-code">{L.math}</pre></>}
        <h3>Prove it</h3><Ask quiz={L.check} />
      </div>
      <div className="ail-card">
        <h3>Experiment {won && "· goal reached ✓"}</h3>
        <L.Demo onGoal={goal} />
        <div className="ail-row"><button className="ail-btn" onClick={askEmbo}>🔥 Ask Embo for a hint</button></div>
        {hint > 0 && <p className="ail-p">{L.hints[(hint - 1) % L.hints.length]}</p>}
      </div>
    </div>
  );
}
