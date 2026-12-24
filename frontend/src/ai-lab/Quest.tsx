import { useEffect, useState, type ReactNode } from "react";
import { useMascot } from "../mascot";
import type { Quiz } from "./lessons";

export type Puzzle = { id: string; title: string; prompt: string; why: string } & (
  | { kind: "order"; steps: string[]; shown: number[] }
  | { kind: "number"; answer: number }
  | { kind: "bug"; lines: string[]; answer: number });
export interface Deep { chapters: { id: string; title: string; body: ReactNode }[]; quiz: Quiz[]; puzzles: Puzzle[] }

const KEY = "iw.ai.quest"; // iw.ai.* is already synced to the account by labSync
const RANKS = [[0, "Observer"], [100, "Apprentice"], [250, "Experimenter"], [450, "Researcher"]] as const;
const load = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") || {}; } catch { return {}; } };

function Question({ q, done, win }: { q: Quiz; done: boolean; win: (xp: number) => void }) {
  const [pick, setPick] = useState<number | null>(null), [missed, setMissed] = useState(false);
  return <div className="ail-q">
    <p className="ail-p">{q.q}</p>
    <div className="ail-row">{q.options.map((o, i) => <button key={o} className={`ail-btn ${pick === i ? "on" : ""}`} onClick={() => { setPick(i); if (i === q.answer) win(missed ? 10 : 20); else setMissed(true); }}>{o}</button>)}</div>
    {(pick !== null || done) && <p className="ail-p">{pick === null || pick === q.answer ? `✓ ${q.why}` : "Not yet. Reread the chapter and try again."}</p>}
  </div>;
}

function Puzzler({ p, done, win }: { p: Puzzle; done: boolean; win: () => void }) {
  const [seq, setSeq] = useState<number[]>([]), [val, setVal] = useState(""), [msg, setMsg] = useState("");
  const check = (ok: boolean) => { if (ok) { win(); setMsg(""); } else setMsg("Not quite. Try again."); };
  return <div className="ail-q">
    <h3>{done ? "✓ " : "🧩 "}{p.title}</h3><p className="ail-p">{p.prompt}</p>
    {p.kind === "order" && <div className="ail-row">{p.shown.map((i) => <button key={i} className={`ail-btn ${seq.includes(i) ? "on" : ""}`} onClick={() => {
      if (seq.includes(i)) return;
      const n = [...seq, i];
      if (n.length < p.steps.length) { setSeq(n); setMsg(""); return; }
      const ok = n.every((v, k) => v === k); check(ok); setSeq(ok ? n : []);
    }}>{seq.includes(i) ? `${seq.indexOf(i) + 1}. ` : ""}{p.steps[i]}</button>)}</div>}
    {p.kind === "number" && <div className="ail-row"><input className="ail-btn" inputMode="text" aria-label="Your answer" value={val} onChange={(e) => setVal(e.target.value)} /><button className="ail-btn" onClick={() => check(val.trim() !== "" && Math.abs(Number(val) - p.answer) < 0.01)}>Check</button></div>}
    {p.kind === "bug" && <div>{p.lines.map((l, i) => <button key={l} className="ail-line" onClick={() => check(i === p.answer)}>{l}</button>)}</div>}
    {(done || msg) && <p className="ail-p">{done ? p.why : msg}</p>}
  </div>;
}

export function Quest({ id, deep }: { id: string; deep: Deep }) {
  const mascot = useMascot();
  const [got, setGot] = useState(load);
  const [view, setView] = useState(deep.chapters[0].id);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(got)); } catch { /* private mode */ } }, [got]);
  const xp = Object.values(got).reduce((a, b) => a + b, 0);
  const rank = [...RANKS].reverse().find(([min]) => xp >= min)![1], next = RANKS.find(([min]) => xp < min);
  const win = (key: string, n: number) => {
    const k = `${id}.${key}`;
    if (k in got) return;
    setGot({ ...got, [k]: n }); mascot.react("cheer", `+${n} XP`);
  };
  const chapter = deep.chapters.find((c) => c.id === view);
  return <section className="ail-card ail-quest">
    <div className="ail-stat">{rank} · {xp} XP{next ? ` · ${next[0] - xp} to ${next[1]}` : ""}</div>
    <div className="ail-meter"><b style={{ width: `${next ? (xp / next[0]) * 100 : 100}%` }} /></div>
    <nav className="ail-tabs">{[...deep.chapters, { id: "quiz", title: "Quiz" }, { id: "puzzles", title: "Puzzles" }].map((c) => <button key={c.id} className={`ail-tab ${view === c.id ? "on" : ""}`} onClick={() => setView(c.id)}>{`${id}.${c.id}` in got ? "✓ " : ""}{c.title}</button>)}</nav>
    {chapter && <>{chapter.body}<div className="ail-row"><button className="ail-btn" onClick={() => win(chapter.id, 15)}>{`${id}.${chapter.id}` in got ? "Chapter complete" : "Mark as understood (+15 XP)"}</button></div></>}
    {view === "quiz" && deep.quiz.map((q, i) => <Question key={q.q} q={q} done={`${id}.q${i}` in got} win={(n) => win(`q${i}`, n)} />)}
    {view === "puzzles" && deep.puzzles.map((p) => <Puzzler key={p.id} p={p} done={`${id}.${p.id}` in got} win={() => win(p.id, 40)} />)}
  </section>;
}
