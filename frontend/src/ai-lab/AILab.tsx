import { useState, type ComponentType } from "react";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { NeuralBackdrop } from "./NeuralBackdrop";
import { Backprop } from "./Backprop";
import { Topic } from "./Topic";
import { LESSONS } from "./lessons";
import "./ai-lab.css";
import { Quest } from "./Quest";
import { BACKPROP } from "./backpropDeep";
import { UserAvatar } from "../components/Avatar";

const ICONS: Record<string, string> = { backprop: "🧠", attention: "👁️", bpe: "🔤", diffusion: "🌫️", ppo: "🎯" };

export function AILab({ username, onLeave, onDiscuss }: { username: string; onLeave: () => void; onDiscuss: () => void }) {
  const [id, setId] = useState("backprop");
  const lesson = LESSONS.find((l) => l.id === id)!;
  return (
    <div className="ail">
      <NeuralBackdrop />
      <div className="ail-wrap">
        <div className="ail-top">
          <button className="ail-btn" onClick={onLeave}><ArrowLeft size={14} style={{ display: "inline", marginRight: 6 }} />Back</button>
          <button className="ail-btn" onClick={onDiscuss}><MessageCircle size={14} style={{ display: "inline", marginRight: 6 }} />Discuss</button>
          <span style={{ marginLeft: "auto", color: "var(--mu)", fontSize: 13, display: "inline-flex", alignItems: "center", gap: 8 }}><UserAvatar name={username} size={26} />{username}</span>
        </div>
        <header className="ail-hero">
          <div className="ail-kick">Deep AI · open the black box</div>
          <h1 className="ail-title">Intelligence, taken apart.</h1>
          <p className="ail-sub">Skip the hype. Each lesson opens one famous algorithm: the problem that stalled researchers, the idea that broke it, the math, the code, and a live model you can break.</p>
        </header>
        <nav className="ail-tabs" aria-label="Lessons">
          {LESSONS.map((l) => <button key={l.id} className={`ail-tab ${id === l.id ? "on" : ""}`} onClick={() => setId(l.id)}>{ICONS[l.id]} {l.title}</button>)}
        </nav>
        {id === "backprop" ? <Backprop /> : <Topic key={id} lesson={lesson} />}
        {id === "backprop" && <Quest id={id} deep={BACKPROP} />}
      </div>
    </div>
  );
}
