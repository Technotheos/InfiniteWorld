import { useState } from "react";
import { Embo, useMascot } from "../mascot";
import "./ai-lab.css";

const KEY = "iw.ai.course1"; // synced to the account by labSync
const X = [-2, -1, 0, 1, 2], Y = [-1.8, -0.7, 1.2, 2.3, 4.1];
const err = (w: number, b: number) => X.map((x, i) => w * x + b - Y[i]);
const loss = (w: number, b: number) => err(w, b).reduce((s, e) => s + e * e, 0) / X.length;
const grad = (w: number, b: number) => { const e = err(w, b); return [e.reduce((s, v, i) => s + v * X[i], 0) * 2 / X.length, e.reduce((s, v) => s + v, 0) * 2 / X.length]; };
const f = (v: number) => (Math.abs(v) > 999 ? v.toExponential(1) : v.toFixed(2));
type P = { w: number; b: number };

const LESSONS = [
  { title: "A model is a guess machine", min: 3, goal: "Fit the line by hand: loss under 0.30.",
    body: ["A model is a function with adjustable numbers. Ours is a line. x is the input, ŷ is the prediction.", "w (weight) tilts the line and b (bias) lifts it. Large language models work on the same principle, with billions of such numbers."],
    eq: "ŷ = w·x + b", hints: ["Set the tilt first, then the height.", "The line should rise: w is above 1.", "Try w near 1.5 and b near 1."] },
  { title: "Measuring wrongness", min: 4, goal: "Shrink the squares until the loss is under 0.05.",
    body: ["Each red line is an error: prediction minus truth. Each square is that error squared.", "The loss is the average area of the squares. Squaring stops errors cancelling out and punishes big misses much more: an error of 2 costs four times an error of 1."],
    eq: "L(w,b) = (1/n) Σ (ŷᵢ − yᵢ)²", hints: ["Attack the largest square.", "Move one slider at a time and watch L.", "w = 1.48 and b = 1.02 is the best possible."] },
  { title: "The slope points the way", min: 5, goal: "With b fixed, find where the slope ∂L/∂w is almost zero (between −0.2 and 0.2).",
    body: ["The curve shows the loss for every value of w. The orange tangent is the derivative: how fast L changes when w moves a little.", "A negative slope means increase w. A positive slope means decrease it. At the bottom of the valley the slope is zero."],
    eq: "∂L/∂w = (2/n) Σ (ŷᵢ − yᵢ)·xᵢ", hints: ["Follow the tangent downhill.", "The bottom is between 1 and 2.", "Set w to 1.48."] },
  { title: "Gradient descent", min: 6, goal: "Reach loss under 0.04 in 10 steps or fewer.",
    body: ["Now let the machine move itself. Compute both slopes, step against them, repeat. The step size is the learning rate η.", "The map shows the loss for every (w, b). Darker is lower. Each dot is one step. This loop, on a far bigger map, is how neural networks train."],
    eq: "w ← w − η·∂L/∂w\nb ← b − η·∂L/∂b", hints: ["Too small a rate crawls.", "Try a rate above 0.2.", "η = 0.25, then press step."] },
  { title: "When learning explodes", min: 4, goal: "Break it: pick a learning rate that pushes the loss above 100.",
    body: ["For this data the loss curves along w with a second derivative of 4. Each step multiplies the distance to the best w by (1 − 4η).", "If that factor is below −1, every step overshoots further than the last. So training diverges when η is above 0.5."],
    eq: "wₜ₊₁ − w* = (1 − 4η)(wₜ − w*)", hints: ["Bigger steps, not smaller.", "Cross the 0.5 line.", "η = 0.6, then take several steps."] },
];

const sx = (x: number) => 150 + x * 55, sy = (y: number) => 190 - y * 32;
function Fit({ w, b, squares }: P & { squares: boolean }) {
  return <svg viewBox="0 0 300 260" role="img" aria-label="Data points and model line">
    <path d="M0 190H300M150 0V260" stroke="#334" />
    {X.map((x, i) => { const p = w * x + b, side = Math.abs(sy(p) - sy(Y[i])); return <g key={x}>
      {squares && <rect x={sx(x)} y={Math.min(sy(p), sy(Y[i]))} width={side} height={side} fill="#f472b6" opacity=".25" />}
      <line x1={sx(x)} x2={sx(x)} y1={sy(p)} y2={sy(Y[i])} stroke="#f472b6" strokeWidth="2" />
      <circle cx={sx(x)} cy={sy(Y[i])} r="5" fill="#22d3ee" /></g>; })}
    <line x1={sx(-2.6)} y1={sy(b - 2.6 * w)} x2={sx(2.6)} y2={sy(b + 2.6 * w)} stroke="#a3e635" strokeWidth="2.5" />
  </svg>;
}
function Curve({ w }: { w: number }) {
  const px = (v: number) => (v + 1) * 60, py = (l: number) => 240 - l * 17, m = grad(w, 1.02)[0];
  return <svg viewBox="0 0 300 260" role="img" aria-label="Loss as a function of w">
    <polyline fill="none" stroke="#22d3ee" strokeWidth="2" points={Array.from({ length: 101 }, (_, i) => { const v = -1 + i / 20; return `${px(v)},${py(loss(v, 1.02))}`; }).join(" ")} />
    <line x1={px(w - 0.6)} y1={py(loss(w, 1.02) - 0.6 * m)} x2={px(w + 0.6)} y2={py(loss(w, 1.02) + 0.6 * m)} stroke="#ff8a2a" strokeWidth="2.5" />
    <circle cx={px(w)} cy={py(loss(w, 1.02))} r="6" fill="#fff" />
    <text x="8" y="16" fill="#8e97c4" fontSize="12">loss ↑</text><text x="270" y="256" fill="#8e97c4" fontSize="12">w →</text>
  </svg>;
}
function Map2D({ path }: { path: P[] }) {
  const px = (w: number) => (w + 1.5) * 50, py = (b: number) => (4 - b) * 40;
  return <svg viewBox="0 0 300 260" role="img" aria-label="Loss map over w and b">
    {Array.from({ length: 30 * 26 }, (_, i) => { const c = i % 30, r = Math.floor(i / 30);
      return <rect key={i} x={c * 10} y={r * 10} width="10.5" height="10.5" fill={`hsl(250 70% ${8 + Math.min(52, Math.sqrt(loss((c + 0.5) / 5 - 1.5, 4 - (r + 0.5) / 4)) * 14)}%)`} />; })}
    <polyline fill="none" stroke="#a3e635" points={path.map((p) => `${px(p.w)},${py(p.b)}`).join(" ")} />
    {path.map((p, i) => <circle key={i} cx={px(p.w)} cy={py(p.b)} r={i === path.length - 1 ? 6 : 3} fill="#a3e635" />)}
    <text x="8" y="16" fill="#fff" fontSize="12">b ↑</text><text x="270" y="254" fill="#fff" fontSize="12">w →</text>
  </svg>;
}

export function AILab({ username, onLeave, onDiscuss }: { username: string; onLeave: () => void; onDiscuss: () => void }) {
  const mascot = useMascot();
  const [passed, setPassed] = useState(() => { try { return Math.min(5, Number(localStorage.getItem(KEY)) || 0); } catch { return 0; } });
  const [at, setAt] = useState<number | null>(null);
  const [path, setPath] = useState<P[]>([{ w: -0.5, b: -1 }]);
  const [lr, setLr] = useState(0.1);
  const [hint, setHint] = useState(0);
  const p = path[path.length - 1], n = at ?? 0, L = LESSONS[n];
  const open = (i: number) => { setAt(i); setHint(0); setPath([i === 2 ? { w: -0.5, b: 1.02 } : { w: -0.5, b: -1 }]); };
  const met = (q: P, steps: number) => [loss(q.w, q.b) < 0.3, loss(q.w, q.b) < 0.05, Math.abs(grad(q.w, q.b)[0]) < 0.2, loss(q.w, q.b) < 0.04 && steps <= 10, loss(q.w, q.b) > 100][n];
  const move = (next: P[]) => {
    setPath(next);
    if (n === passed && met(next[next.length - 1], next.length - 1)) {
      setPassed(n + 1); mascot.react("cheer", n === 4 ? "Course complete!" : "Next lesson unlocked!");
      try { localStorage.setItem(KEY, String(n + 1)); } catch { /* private mode */ }
    }
  };
  const step = () => { const [gw, gb] = grad(p.w, p.b); move([...path, { w: p.w - lr * gw, b: p.b - lr * gb }]); };
  const slider = (k: "w" | "b") => <label className="ail-slide">{k} = {f(p[k])}<input type="range" min={k === "w" ? -1 : -2} max={k === "w" ? 4 : 3} step="0.02" value={p[k]} onChange={(e) => move([{ ...p, [k]: +e.target.value }])} /></label>;
  const [gw, gb] = grad(p.w, p.b);

  return <div className="ail"><div className="ail-wrap">
    <div className="ail-row">
      <button className="ail-btn" onClick={at === null ? onLeave : () => setAt(null)}>{at === null ? "Back" : "All lessons"}</button>
      <button className="ail-btn" onClick={onDiscuss}>Discuss</button>
    </div>
    {at === null ? <>
      <header className="ail-cover">
        <h1>How machines learn</h1>
        <p>From a single straight line to the training loop behind modern AI. Five lessons, about 22 minutes, each with a task you have to solve.</p>
        <button className="ail-btn on" onClick={() => open(Math.min(passed, 4))}>{passed === 0 ? "Start lesson 1" : passed === 5 ? "Review the course" : `Continue lesson ${passed + 1}`}</button>
        <progress max={5} value={passed} aria-label="Course progress" />
      </header>
      <ol className="ail-list">{LESSONS.map((l, i) => <li key={l.title}><button disabled={i > passed} onClick={() => open(i)}>
        <b>{i + 1}</b><span>{l.title}<small>{l.goal}</small></span><em>{i < passed ? "Passed" : i > passed ? "Locked" : `${l.min} min`}</em>
      </button></li>)}</ol>
      {passed === 5 && <div className="ail-cert"><h2>Certificate of completion</h2><p><b>{username}</b> finished How machines learn.</p></div>}
    </> : <article>
      <h2>{n + 1}. {L.title}</h2>
      {L.body.map((t) => <p key={t}>{t}</p>)}
      <pre className="ail-code">{L.eq}</pre>
      <div className="ail-lab">
        <div>{n === 2 ? <Curve w={p.w} /> : <Fit w={p.w} b={p.b} squares={n === 1} />}{n > 2 && <Map2D path={path} />}</div>
        <div>
          <p><strong>Your task:</strong> {L.goal}</p>
          {n < 3 ? <>{slider("w")}{n < 2 && slider("b")}</> : <>
            <label className="ail-slide">learning rate η = {f(lr)}<input type="range" min="0.02" max="0.7" step="0.01" value={lr} onChange={(e) => setLr(+e.target.value)} /></label>
            <div className="ail-row"><button className="ail-btn on" onClick={step}>Take one step</button><button className="ail-btn" onClick={() => open(n)}>Reset</button><span>{path.length - 1} steps</span></div>
          </>}
          <pre className="ail-code">{`loss = ${f(loss(p.w, p.b))}\n∂L/∂w = ${f(gw)}${n > 2 ? `\n∂L/∂b = ${f(gb)}\nnext w = ${f(p.w)} − ${f(lr)} × (${f(gw)})` : ""}`}</pre>
          {n < passed && <p className="ail-pass">Task passed. {n < 4 && <button className="ail-btn on" onClick={() => open(n + 1)}>Next lesson</button>}</p>}
          <div className="ail-coach"><Embo pose={n < passed ? "cheer" : "idle"} />
            <p>{hint ? L.hints[hint - 1] : "Stuck? Ask me."}</p>
            <button className="ail-btn" disabled={hint === 3} onClick={() => setHint(hint + 1)}>Hint {Math.min(hint + 1, 3)}/3</button>
          </div>
        </div>
      </div>
    </article>}
  </div></div>;
}
