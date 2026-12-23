import { useState } from "react";

export type DemoProps = { onGoal: () => void };
const pct = (v: number) => `${Math.round(v * 100)}%`;
const softmax = (z: number[]) => { const m = Math.max(...z), e = z.map((v) => Math.exp(v - m)), s = e.reduce((a, b) => a + b, 0); return e.map((v) => v / s); };
const Bar = ({ label, v }: { label: string; v: number }) => <div className="ail-bar"><span>{label}</span><i><b style={{ width: pct(v) }} /></i><em>{pct(v)}</em></div>;
const Slider = ({ label, value, min, max, step, set }: { label: string; value: number; min: number; max: number; step: number; set: (v: number) => void }) =>
  <label className="ail-slide">{label}: {value}<input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(+e.target.value)} /></label>;

// Keys are [living thing, action]. Hand-picked for teaching, not learned.
const WORDS: [string, number, number][] = [["The", 0, 0], ["cat", 3, 0], ["sat", 0, 3], ["because", 0, 0.5], ["it", 1, 0], ["was", 0, 1], ["tired", 1.5, 0.5]];
export function Attention({ onGoal }: DemoProps) {
  const [q, setQ] = useState([0, 1]);
  const w = softmax(WORDS.map(([, a, b]) => (q[0] * a + q[1] * b) / Math.SQRT2));
  const set = (i: number) => (v: number) => { const n = q.map((x, j) => (j === i ? v : x)); setQ(n); if (softmax(WORDS.map(([, a, b]) => (n[0] * a + n[1] * b) / Math.SQRT2))[1] >= 0.6) onGoal(); };
  return <>
    <p>You are writing the query for the word “it”. Make it put at least 60% of its attention on “cat”.</p>
    <Slider label="Looking for a living thing" value={q[0]} min={-2} max={3} step={0.25} set={set(0)} />
    <Slider label="Looking for an action" value={q[1]} min={-2} max={3} step={0.25} set={set(1)} />
    {WORDS.map(([t], i) => <Bar key={t} label={t} v={w[i]} />)}
  </>;
}

const CORPUS = "low lower lowest slow low".split(" ").map((w) => w.split(""));
function topPair(c: string[][]) {
  const n = new Map<string, number>();
  for (const w of c) for (let i = 0; i < w.length - 1; i++) { const k = `${w[i]} ${w[i + 1]}`; n.set(k, (n.get(k) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0];
}
function merge(c: string[][], pair: string) {
  const [a, b] = pair.split(" ");
  return c.map((w) => { const o: string[] = []; for (let i = 0; i < w.length; i++) { if (w[i] === a && w[i + 1] === b) { o.push(a + b); i++; } else o.push(w[i]); } return o; });
}
export function Bpe({ onGoal }: DemoProps) {
  const [c, setC] = useState(CORPUS);
  const top = topPair(c), count = c.flat().length;
  return <>
    <p>Merge the most common neighbours until the text is 9 tokens or fewer. Now: <b>{count}</b>.</p>
    <div className="ail-toks">{c.map((w, i) => <span key={i}>{w.map((t, j) => <kbd key={j}>{t}</kbd>)}</span>)}</div>
    <div className="ail-row">
      <button className="ail-btn" disabled={!top} onClick={() => { const n = merge(c, top[0]); setC(n); if (n.flat().length <= 9) onGoal(); }}>{top ? `Merge “${top[0].replace(" ", "” + “")}” (seen ${top[1]}×)` : "Nothing left to merge"}</button>
      <button className="ail-btn" onClick={() => setC(CORPUS)}>Start over</button>
    </div>
  </>;
}

// Ideal denoiser for a known data set: real diffusion sampling (DDIM), with exact math in place of a trained network.
const RING = Array.from({ length: 24 }, (_, i) => [0.7 * Math.cos(i / 24 * 6.2832), 0.7 * Math.sin(i / 24 * 6.2832)]);
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(6.2832 * Math.random());
const alpha = (t: number) => Math.cos(t * Math.PI / 2) ** 2;
function sample(start: number[][], steps: number) {
  return start.map((p) => {
    let [x, y] = p;
    for (let s = steps; s > 0; s--) {
      const a = alpha(0.999 * s / steps), an = alpha(0.999 * (s - 1) / steps);
      const w = softmax(RING.map(([u, v]) => -((x - Math.sqrt(a) * u) ** 2 + (y - Math.sqrt(a) * v) ** 2) / (2 * (1 - a))));
      const u = w.reduce((t, k, i) => t + k * RING[i][0], 0), v = w.reduce((t, k, i) => t + k * RING[i][1], 0);
      const step = (z: number, z0: number) => Math.sqrt(an) * z0 + Math.sqrt(1 - an) * (z - Math.sqrt(a) * z0) / Math.sqrt(1 - a);
      x = step(x, u); y = step(y, v);
    }
    return [x, y];
  });
}
const noise = () => Array.from({ length: 120 }, () => [gauss(), gauss()]);
export function Diffusion({ onGoal }: DemoProps) {
  const [steps, setSteps] = useState(1);
  const [pts, setPts] = useState(noise);
  const [score, setScore] = useState<number | null>(null);
  const run = () => { const out = sample(noise(), steps), s = out.filter(([x, y]) => Math.abs(Math.hypot(x, y) - 0.7) < 0.08).length / out.length; setPts(out); setScore(s); if (s >= 0.9) onGoal(); };
  return <>
    <p>Turn pure static into the ring the model knows. Get 90% of the points onto it.</p>
    <svg className="ail-plot" viewBox="-1.6 -1.6 3.2 3.2" role="img" aria-label="Sampled points">
      <circle r="0.7" fill="none" stroke="#8e97c4" strokeWidth="0.01" strokeDasharray="0.05" />
      {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="0.025" fill="#22d3ee" />)}
    </svg>
    <Slider label="Denoising steps" value={steps} min={1} max={30} step={1} set={setSteps} />
    <div className="ail-row"><button className="ail-btn" onClick={run}>Generate from noise</button><button className="ail-btn" onClick={() => { setPts(noise()); setScore(null); }}>Show the static</button>{score !== null && <b>{pct(score)} on the ring</b>}</div>
  </>;
}

const PAYOUT = [0.3, 0.5, 0.8];
export function Ppo({ onGoal }: DemoProps) {
  const [z, setZ] = useState([0, 0, 0]);
  const [lr, setLr] = useState(0.3);
  const [clip, setClip] = useState(true);
  const [rounds, setRounds] = useState(0);
  const train = () => {
    const old = softmax(z);
    const batch = Array.from({ length: 20 }, () => { let r = Math.random(), a = 0; while (a < 2 && r > old[a]) r -= old[a++]; return { a, r: Math.random() < PAYOUT[a] ? 1 : 0 }; });
    const base = batch.reduce((s, b) => s + b.r, 0) / batch.length;
    const n = [...z];
    for (let epoch = 0; epoch < 4; epoch++) for (const b of batch) {
      const p = softmax(n), ratio = p[b.a] / old[b.a], adv = b.r - base;
      if (clip && ((adv > 0 && ratio > 1.2) || (adv < 0 && ratio < 0.8))) continue;
      n.forEach((_, i) => { n[i] += (lr / 20) * adv * ratio * ((i === b.a ? 1 : 0) - p[i]); });
    }
    setZ(n); setRounds(rounds + 1);
    if (softmax(n)[2] >= 0.9) onGoal();
  };
  return <>
    <p>Three slot machines, unknown payouts. Train the policy until it picks the best one 90% of the time.</p>
    {softmax(z).map((p, i) => <Bar key={i} label={`Machine ${"ABC"[i]}`} v={p} />)}
    <Slider label="Learning rate" value={lr} min={0.1} max={3} step={0.1} set={setLr} />
    <label className="ail-slide"><span><input type="checkbox" checked={clip} onChange={(e) => setClip(e.target.checked)} /> PPO clipping (limit each update)</span></label>
    <div className="ail-row"><button className="ail-btn" onClick={train}>Play 20 rounds and learn</button><button className="ail-btn" onClick={() => { setZ([0, 0, 0]); setRounds(0); }}>Reset policy</button><span>{rounds} updates</span></div>
  </>;
}
