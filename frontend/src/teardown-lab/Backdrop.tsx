import { useEffect, useRef } from 'react';

/** Faint wires with bytes drifting along them, hopping between four strata. Static when motion is off. */
export function Backdrop({ animate }: { animate: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let w = 0, h = 0, raf = 0, last = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const lanes = [0.16, 0.38, 0.6, 0.82];
    const hexs = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
    type P = { x: number; lane: number; to: number; t: number; v: number; s: string };
    const ps: P[] = [];
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ps.length = 0;
      const n = Math.max(10, Math.round(w / 70));
      for (let i = 0; i < n; i++) ps.push({ x: Math.random() * w, lane: i % 4, to: -1, t: 0, v: 18 + Math.random() * 40, s: hexs() });
    };
    const draw = (dt: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.lineWidth = 1;
      lanes.forEach((f, i) => {
        ctx.strokeStyle = i % 2 ? 'rgba(155,140,255,.09)' : 'rgba(233,184,114,.07)';
        ctx.beginPath(); ctx.moveTo(0, f * h); ctx.lineTo(w, f * h); ctx.stroke();
      });
      ctx.font = '11px ui-monospace, Menlo, monospace';
      for (const p of ps) {
        p.x += p.v * dt;
        if (p.x > w + 20) { p.x = -20; p.lane = Math.floor(Math.random() * 4); p.to = -1; p.s = hexs(); }
        if (p.to < 0 && animate && Math.random() < dt * 0.05) p.to = p.lane < 3 ? p.lane + 1 : p.lane - 1;
        let y = lanes[p.lane]! * h;
        if (p.to >= 0) {
          p.t += dt / 0.9;
          const a = lanes[p.lane]! * h, z = lanes[p.to]! * h;
          y = a + (z - a) * Math.min(1, p.t);
          ctx.strokeStyle = 'rgba(155,140,255,.22)';
          ctx.beginPath(); ctx.moveTo(p.x, a); ctx.lineTo(p.x, z); ctx.stroke();
          if (p.t >= 1) { p.lane = p.to; p.to = -1; p.t = 0; }
        }
        ctx.fillStyle = p.lane % 2 ? 'rgba(155,140,255,.5)' : 'rgba(233,184,114,.5)';
        ctx.fillText(p.s, p.x, y - 4);
      }
    };
    const loop = (ts: number) => {
      const dt = Math.min(0.05, (ts - last) / 1000 || 0.016);
      last = ts;
      if (!document.hidden) draw(dt);
      raf = requestAnimationFrame(loop);
    };
    resize();
    draw(0);
    const ro = new ResizeObserver(() => { resize(); if (!animate) draw(0); });
    ro.observe(canvas);
    if (animate) raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [animate]);

  return <canvas ref={ref} className="td-backdrop" aria-hidden />;
}
