import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Pause, Play, RotateCcw, ShieldAlert, ShieldCheck, SkipBack, SkipForward } from 'lucide-react';
import { clamp, lerp } from './math';
import type { Mission, Status } from './missions';
import { Inspector } from './Inspector';
import { renderScene } from './renderer';
import { arriveAt, buildSteps, metricsAt, startAt, stepIndexAt, totalTime } from './timeline';
import { FOCUS } from './ui';

/* ========================================================================== */
/*  SimStage: canvas + HUD + transport controls + wire inspector              */
/* ========================================================================== */

const SPEEDS = [0.5, 1, 2] as const;

/** Log-scaled bar so 1 and 120,000 can share one gauge and both stay visible. */
const barPct = (v: number, max: number) => (v <= 0 ? 0 : Math.max(2.5, (Math.log10(1 + v) / Math.log10(1 + max)) * 100));

export function SimStage({
  mission,
  patched,
  autoPlay,
  runToken,
}: {
  mission: Mission;
  patched: boolean;
  autoPlay: boolean;
  runToken: number;
}) {
  const reduce = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );
  const steps = useMemo(() => buildSteps(mission, patched), [mission, patched]);
  const total = totalTime(steps.length);
  const byId = useMemo(() => new Map(mission.actors.map((a) => [a.id, a])), [mission]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tRef = useRef(0);
  const camRef = useRef({ yaw: -0.3, pitch: 0.42, dragging: false, x: 0, y: 0, fx: 0, fy: 0, fz: 0, zoom: 1 });
  const [playing, setPlaying] = useState(autoPlay && !reduce);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const speedRef = useRef<number>(1);
  speedRef.current = speed;
  const [follow, setFollow] = useState(!reduce);
  const followRef = useRef(follow);
  followRef.current = follow;
  const [, setTick] = useState(0);

  // Restart whenever the parent asks for a new run.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    tRef.current = 0;
    setPlaying(true);
  }, [runToken]);

  // HUD refresh (the canvas runs its own loop).
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 100);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();
    let time = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      if (playingRef.current) {
        tRef.current = Math.min(total, tRef.current + dt * speedRef.current);
        if (tRef.current >= total) {
          playingRef.current = false;
          setPlaying(false);
        }
      }

      // Follow camera: ease toward the midpoint of the step that is happening, and back out when idle.
      const c = camRef.current;
      const t = tRef.current;
      const i = stepIndexAt(steps.length, t);
      const s = steps[i];
      const A = byId.get(s.from);
      const B = byId.get(s.to);
      const running = t >= startAt(0) - 0.2 && t < arriveAt(steps.length - 1) + 1.2;
      let tx = 0;
      let ty = 0;
      let tz = 0;
      let tzoom = 1;
      if (followRef.current && running && A && B) {
        const dist = Math.hypot(B.pos[0] - A.pos[0], B.pos[1] - A.pos[1], B.pos[2] - A.pos[2]);
        tx = (A.pos[0] + B.pos[0]) * 0.3;
        ty = (A.pos[1] + B.pos[1]) * 0.3;
        tz = (A.pos[2] + B.pos[2]) * 0.3;
        tzoom = 1 + clamp((12 - dist) / 34, 0, 0.2);
      }
      const k = reduce ? 1 : 1 - Math.exp(-dt * 2.4);
      c.fx = lerp(c.fx, tx, k);
      c.fy = lerp(c.fy, ty, k);
      c.fz = lerp(c.fz, tz, k);
      c.zoom = lerp(c.zoom, tzoom, k);

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const sway = reduce || c.dragging ? 0 : Math.sin(time * 0.18) * 0.22;
      renderScene(
        ctx,
        w,
        h,
        time,
        { yaw: c.yaw + sway, pitch: c.pitch, fx: c.fx, fy: c.fy, fz: c.fz, zoom: c.zoom },
        mission,
        steps,
        tRef.current,
        reduce,
      );
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [mission, steps, total, reduce, byId]);

  const t = tRef.current;
  const idx = stepIndexAt(steps.length, t);
  const step = steps[idx];
  const metrics = metricsAt(mission, steps, t);
  const last = steps.length - 1;
  const rejected = steps[last].blocked && t >= arriveAt(last);
  const status: Status = rejected ? { tone: 'ok', text: 'Attack rejected, bridge stays solvent' } : mission.status(metrics);

  const toneClass =
    status.tone === 'bad'
      ? 'text-[#ff5d4a] border-[#ff5d4a]/40 bg-[#ff5d4a]/10'
      : status.tone === 'ok'
        ? 'text-[#5eead4] border-[#5eead4]/40 bg-[#5eead4]/10'
        : 'text-[#a49fb0] border-white/10 bg-white/5';

  // Balance sheet: backing against claims, with the unbacked gap called out.
  const [backing, claims] = mission.meters;
  const vb = metrics[backing.id];
  const vc = metrics[claims.id];
  const mx = Math.max(1, vb, vc);
  const gap = vc - vb;
  const broken = gap > 0.5;

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    Object.assign(camRef.current, { dragging: true, x: e.clientX, y: e.clientY });
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = camRef.current;
    if (!c.dragging) return;
    c.yaw -= (e.clientX - c.x) * 0.006;
    c.pitch = clamp(c.pitch + (e.clientY - c.y) * 0.004, 0.08, 1.0);
    c.x = e.clientX;
    c.y = e.clientY;
  };
  const up = () => {
    camRef.current.dragging = false;
  };
  const key = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const c = camRef.current;
    if (e.key === 'ArrowLeft') c.yaw -= 0.1;
    else if (e.key === 'ArrowRight') c.yaw += 0.1;
    else if (e.key === 'ArrowUp') c.pitch = clamp(c.pitch + 0.05, 0.08, 1.0);
    else if (e.key === 'ArrowDown') c.pitch = clamp(c.pitch - 0.05, 0.08, 1.0);
  };

  const togglePlay = () => {
    if (!playing && tRef.current >= total) tRef.current = 0;
    setPlaying(!playing);
  };

  /** Jump to the moment step i lands, so its check card and inspector are on screen. Pauses. */
  const seekStep = (i: number) => {
    const n = Math.max(0, Math.min(last, i));
    tRef.current = arriveAt(n) + 0.05;
    setPlaying(false);
  };

  const ctrl = `w-10 h-10 rounded-full flex items-center justify-center border border-white/10 text-[#a49fb0] hover:text-[#eee9dc] hover:bg-white/5 transition disabled:opacity-30 disabled:cursor-not-allowed ${FOCUS}`;

  return (
    <div>
      <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-[#06050b]">
        <canvas
          ref={canvasRef}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={key}
          tabIndex={0}
          role="img"
          aria-label={`3D replay of the ${mission.title} incident. Drag to rotate, or use the arrow keys. The captions and the wire inspector below describe each step.`}
          className={`block w-full aspect-[4/3] sm:aspect-[16/11] cursor-grab active:cursor-grabbing touch-none ${FOCUS}`}
        />

        {/* Balance sheet */}
        <div
          className="pointer-events-none absolute left-2 top-2 sm:left-3 sm:top-3 w-[206px] sm:w-[232px] scale-[.88] sm:scale-100 origin-top-left px-3 py-2 rounded-xl bg-[#06050b]/80 border border-white/10 backdrop-blur-md"
          aria-label="Balance sheet"
        >
          <div className="flex items-center justify-between text-[9px] font-mono tracking-[0.18em] text-[#7c778a] mb-1.5">
            <span>BALANCE SHEET</span>
            <span>LOG SCALE</span>
          </div>
          {[
            { m: backing, v: vb, color: 'bg-[#5eead4]' },
            { m: claims, v: vc, color: broken ? 'bg-[#ff5d4a]' : 'bg-[#9b8cff]' },
          ].map(({ m, v, color }) => (
            <div key={m.id} className="mb-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[10.5px] text-[#a49fb0] leading-tight">{m.label}</span>
                <span className="text-sm font-semibold tabular-nums leading-tight">{Math.round(v).toLocaleString()}</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mt-1">
                <div className={`h-full rounded-full ${color}`} style={{ width: `${barPct(v, mx)}%`, transition: 'width .12s linear' }} />
              </div>
            </div>
          ))}
          <div
            className={`text-[10.5px] font-semibold tabular-nums pt-1 border-t border-white/10 ${
              broken ? 'text-[#ff8a7a]' : vc > 0 ? 'text-[#5eead4]' : 'text-[#7c778a]'
            }`}
          >
            {broken ? `Unbacked: ${Math.round(gap).toLocaleString()}` : vc > 0 ? 'Fully backed' : 'No activity'}
          </div>
        </div>

        {/* Status */}
        <div
          className={`pointer-events-none absolute right-2 top-2 sm:right-3 sm:top-3 max-w-[44%] sm:max-w-[50%] px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl border text-[10px] sm:text-xs leading-snug font-medium flex items-center gap-2 backdrop-blur-md ${toneClass}`}
        >
          {status.tone === 'bad' ? <ShieldAlert size={14} className="shrink-0" /> : <ShieldCheck size={14} className="shrink-0" />}
          {status.text}
        </div>

        {/* Caption */}
        <div
          className="pointer-events-none sm:absolute sm:inset-x-0 sm:bottom-0 px-4 pt-3 sm:pt-10 pb-3 bg-[#06050b] sm:bg-transparent sm:bg-gradient-to-t from-[#06050b] via-[#06050b]/85 to-transparent"
          aria-live="polite"
        >
          <div className="text-[11px] text-[#a49fb0]">
            Step {idx + 1} of {steps.length}
          </div>
          <div className="text-sm font-semibold text-[#eee9dc]">{step.title}</div>
          <p className="text-xs text-[#c9c4d2] leading-relaxed mt-0.5">
            {step.blocked && t >= arriveAt(idx) ? step.blockedText : step.detail}
          </p>
        </div>
      </div>

      {/* Transport */}
      <div className="mt-3 flex items-center gap-2 sm:gap-3">
        <button
          onClick={togglePlay}
          aria-label={playing ? 'Pause replay' : 'Play replay'}
          className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center bg-[#e9b872] text-[#1a1208] hover:brightness-110 transition ${FOCUS}`}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          onClick={() => {
            tRef.current = 0;
            setPlaying(true);
          }}
          aria-label="Restart replay"
          className={`${ctrl} shrink-0`}
        >
          <RotateCcw size={15} />
        </button>
        <button onClick={() => seekStep(idx - 1)} disabled={idx === 0 && t < arriveAt(0)} aria-label="Previous step" className={`${ctrl} shrink-0`}>
          <SkipBack size={15} />
        </button>
        <button onClick={() => seekStep(idx + 1)} disabled={idx === last} aria-label="Next step" className={`${ctrl} shrink-0`}>
          <SkipForward size={15} />
        </button>

        <div className="relative flex-1 min-w-[80px]">
          <input
            type="range"
            min={0}
            max={total}
            step={0.01}
            value={t}
            onChange={(e) => {
              tRef.current = parseFloat(e.target.value);
              setPlaying(false);
            }}
            aria-label="Replay position"
            className={`block w-full accent-[#e9b872] ${FOCUS}`}
          />
          {/* One tick per step, where it lands */}
          <div className="pointer-events-none absolute inset-x-[7px] -bottom-1.5 h-1.5" aria-hidden="true">
            {steps.map((s, i) => (
              <span
                key={i}
                className={`absolute top-0 w-[2px] h-1.5 rounded-full ${
                  s.blocked ? 'bg-[#5eead4]' : s.kind === 'bad' ? 'bg-[#ff5d4a]' : s.kind === 'sig' ? 'bg-[#9b8cff]' : 'bg-[#e9b872]'
                }`}
                style={{ left: `${(arriveAt(i) / total) * 100}%` }}
              />
            ))}
          </div>
        </div>
        <span className="hidden min-[460px]:block text-xs text-[#a49fb0] tabular-nums w-[84px] text-right shrink-0">
          {t.toFixed(1)}s / {total.toFixed(1)}s
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#a49fb0]">
        <div className="inline-flex items-center gap-1.5" role="group" aria-label="Playback speed">
          <span>Speed</span>
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              onClick={() => setSpeed(sp)}
              aria-pressed={speed === sp}
              className={`px-2.5 py-1 rounded-lg border font-mono transition ${FOCUS} ${
                speed === sp ? 'border-[#e9b872] bg-[#e9b872]/10 text-[#f5dcb4]' : 'border-white/10 hover:text-[#eee9dc] hover:bg-white/5'
              }`}
            >
              {sp}×
            </button>
          ))}
        </div>
        <button
          onClick={() => setFollow((f) => !f)}
          aria-pressed={follow}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition ${FOCUS} ${
            follow ? 'border-[#e9b872] bg-[#e9b872]/10 text-[#f5dcb4]' : 'border-white/10 hover:text-[#eee9dc] hover:bg-white/5'
          }`}
        >
          <Crosshair size={13} /> Follow the action
        </button>
        <span className="hidden sm:inline text-[11px] text-[#6d6880]">Drag to orbit · click a step below to jump to it</span>
      </div>

      <Inspector mission={mission} steps={steps} t={t} metrics={metrics} onSelect={seekStep} />
    </div>
  );
}
