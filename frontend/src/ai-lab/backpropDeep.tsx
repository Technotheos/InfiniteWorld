import { useMemo, useState } from "react";
import type { Deep } from "./Quest";

const N = 48;
function rng(seed: number) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }

/** Real forward and backward passes through a random tanh network; returns log10 gradient norm per layer. */
function gradients(depth: number, gain: number, residual: boolean) {
  const r = rng(7), g = () => Math.sqrt(-2 * Math.log(r())) * Math.cos(6.2832 * r());
  let h = Array.from({ length: N }, g);
  const layers = Array.from({ length: depth }, () => {
    const W = Array.from({ length: N }, () => Array.from({ length: N }, () => (g() * gain) / Math.sqrt(N)));
    const t = W.map((row) => Math.tanh(row.reduce((s, w, k) => s + w * h[k], 0)));
    h = residual ? h.map((v, i) => v + t[i]) : t;
    return { W, t };
  });
  let d = Array.from({ length: N }, g);
  return layers.reverse().map(({ W, t }) => {
    const local = d.map((v, i) => v * (1 - t[i] * t[i]));
    const back = d.map((_, k) => W.reduce((s, row, i) => s + row[k] * local[i], 0));
    d = residual ? d.map((v, k) => v + back[k]) : back;
    return Math.log10(Math.hypot(...d) + 1e-30);
  }).reverse();
}

function DepthLab() {
  const [depth, setDepth] = useState(30), [gain, setGain] = useState(0.8), [res, setRes] = useState(false);
  const v = useMemo(() => gradients(depth, gain, res), [depth, gain, res]);
  const top = Math.max(...v), span = Math.max(1, top - Math.min(...v));
  return <>
    <svg viewBox="0 0 300 90" width="100%" role="img" aria-label="Gradient norm per layer, log scale">
      {v.map((x, i) => <rect key={i} x={(i * 300) / depth} width={300 / depth - 1} y={90 - (8 + ((x - (top - span)) / span) * 80)} height={8 + ((x - (top - span)) / span) * 80} fill="#f472b6" />)}
    </svg>
    <p className="ail-stat">layer 1 vs layer {depth}: gradient norm ratio {(10 ** (v[0] - v[depth - 1])).toExponential(1)}</p>
    <div className="ail-row">
      <label>depth {depth}<input type="range" min={5} max={60} value={depth} onChange={(e) => setDepth(+e.target.value)} /></label>
      <label>init gain {gain.toFixed(1)}<input type="range" min={0.2} max={3} step={0.1} value={gain} onChange={(e) => setGain(+e.target.value)} /></label>
      <label><input type="checkbox" checked={res} onChange={(e) => setRes(e.target.checked)} />residual connections</label>
    </div>
  </>;
}

const P = ({ children }: { children: React.ReactNode }) => <p className="ail-p">{children}</p>;
const Eq = ({ children, note }: { children: string; note: string }) => <code className="ail-eq">{children}<small>{note}</small></code>;

export const BACKPROP: Deep = {
  chapters: [
    { id: "autodiff", title: "1. Why reverse", body: <>
      <P>Backprop is reverse-mode automatic differentiation. The chain rule gives a product of Jacobians, and the only choice is which end you multiply from.</P>
      <Eq note="forward mode (JVP): one pass per input direction">J·v = J_L (… (J_2 (J_1 v)))</Eq>
      <Eq note="reverse mode (VJP): one pass per output">uᵀJ = (((uᵀ J_L) J_(L−1)) …) J_1</Eq>
      <P>A loss has one output and up to billions of inputs, so reverse wins. No Jacobian is ever built: each op only implements its VJP. The price is memory, because activations from the forward pass must be kept.</P>
      <P>Apply it: gradient checkpointing keeps about √L activations and recomputes the rest, cutting activation memory from O(L) to O(√L) for roughly one extra forward pass.</P>
    </> },
    { id: "signal", title: "2. Signal through depth", body: <>
      <P>The gradient reaching an early layer is a product of one Jacobian per layer above it. Its size is set by their singular values, so it tends to shrink or grow exponentially.</P>
      <Eq note="keep forward variance stable: Xavier for tanh, He for ReLU">Var(W) = 2/(n_in + n_out)    or    2/n_in</Eq>
      <Eq note="residual block: the identity gives the gradient a direct path">∂(x + F(x))/∂x = I + ∂F/∂x</Eq>
      <P>Break it yourself. These are real gradients of a 48-wide random tanh network. Try gain 0.4, then 3, then turn on residuals. Residuals stop the collapse but can let gradients grow, which is one reason transformers also normalise.</P>
      <DepthLab />
    </> },
    { id: "practice", title: "3. Debugging real training", body: <>
      <P>Softmax with cross-entropy has the same clean output gradient you saw for the sigmoid.</P>
      <Eq note="z are logits, y is the one-hot target">∂L/∂z = softmax(z) − y</Eq>
      <P>Check in this order: the initial loss is near ln(classes); the model can drive the loss to about zero on a single batch; gradient norms per layer are finite and of sensible size; a finite-difference check passes in float64 for any custom op.</P>
      <P>Apply it: in PyTorch, log p.grad.norm() / p.norm() per parameter after backward(). A layer far from the others is where to look first. Gradients accumulate, so call zero_grad() between steps.</P>
    </> },
  ],
  quiz: [
    { q: "A scalar loss has 10⁹ parameters. How many forward-mode passes give the full gradient?", options: ["1", "2", "10⁹"], answer: 2, why: "One per input direction. Reverse mode needs a single backward pass." },
    { q: "A fresh language model has a 50,000-token vocabulary. What first loss do you expect?", options: ["About 10.8", "About 1.0", "About 50,000"], answer: 0, why: "A uniform guess costs ln(50,000) ≈ 10.8." },
    { q: "What does gradient checkpointing trade?", options: ["Accuracy for speed", "Extra compute for less memory", "Memory for fewer parameters"], answer: 1, why: "It recomputes activations instead of storing them all." },
    { q: "Which initial weight variance suits a ReLU layer?", options: ["1", "1/n_in²", "2/n_in"], answer: 2, why: "ReLU zeroes about half the signal, so the factor 2 compensates." },
  ],
  puzzles: [
    { id: "order", kind: "order", title: "Rebuild the training step", prompt: "Tap the steps in order.", shown: [2, 4, 0, 3, 1],
      steps: ["Forward, storing activations", "Compute the loss", "Error at the output", "Send error back layer by layer", "Update the weights"],
      why: "Weights change last: the backward pass needs the same W used in the forward pass." },
    { id: "hand", kind: "number", title: "Gradient by hand", prompt: "a = tanh(w·x), ŷ = v·a, L = ½(ŷ − t)². With x = 2, w = 0, v = 3, t = 1, what is ∂L/∂w?", answer: -6,
      why: "(ŷ − t) · v · (1 − a²) · x = (−1)(3)(1)(2) = −6." },
    { id: "bug", kind: "bug", title: "Find the silent bug", prompt: "It runs and the loss even falls a little. Tap the wrong line.", answer: 4,
      lines: ["h  = np.tanh(x @ W1)", "p  = softmax(h @ W2)", "d2 = (p - y) / len(x)", "g2 = h.T @ d2", "d1 = (d2 @ W2.T) * (1 - h)", "g1 = x.T @ d1"],
      why: "The tanh slope is 1 − h², not 1 − h. A gradient check catches this." },
  ],
};
