import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import { ImportedSpecimens } from './ImportedSpecimens';
import './teardown.css';
import { UserAvatar } from '../components/Avatar';
import { usePrefs } from '../hooks/usePrefs';
import { Backdrop } from './Backdrop';
import { LayerStack } from './Layers';
import { Rack, RACK, type RackCase } from './Rack';
import { BinaryRoom, openLayers } from './BinaryRoom';
import { MISSIONS } from './missions';
import { emptyMission, introSeen, loadState, markIntroSeen, rankFor, saveState, solvedCount, totalXp, type MissionState, type TeardownState } from './store';

export interface TeardownBayProps {
  username?: string | null;
  /** Back to the Home hub. */
  onLeave: () => void;
  /** Optional: open the live chat room for this lab. */
  onDiscuss?: () => void;
}

type Phase = 'intro' | 'hub';

/** The sealed object floats, splits into its four layers, then settles into the hub. */
function Intro({ reduce, onDone }: { reduce: boolean; onDone: () => void }) {
  const [step, setStep] = useState<0 | 1 | 2>(0); // sealed, split, settle
  useEffect(() => {
    const t1 = window.setTimeout(() => setStep(1), 1300);
    const t2 = window.setTimeout(() => setStep(2), 3600);
    const t3 = window.setTimeout(onDone, 4500);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); };
  }, [onDone]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') onDone(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onDone]);
  const gap = step === 0 ? 3 : step === 1 ? 62 : 16;
  const caption = step === 0 ? 'SEALED OBJECT · NO MANUAL' : step === 1 ? 'SHELL · LOGIC · MEMORY · CORE' : 'TAKE IT APART';
  return (
    <motion.div
      className="td-intro"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: reduce ? 0.1 : 0.7 } }}
      onClick={onDone}
      role="presentation"
    >
      <div className={`td-intro-stack s${step}`}>
        <LayerStack gap={gap} size={260} flow={!reduce && step > 0} float={!reduce} labels speed={1600} />
      </div>
      <div className="td-intro-cap td-mono" aria-live="polite">{caption}</div>
      <button className="td-skip td-mono" onClick={onDone}>SKIP</button>
    </motion.div>
  );
}

/** "Open the case": two glass doors part to show the room. */
function CaseDoors({ label, onMid, onDone }: { label: string; onMid: () => void; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const a = window.setTimeout(() => { onMid(); setOpen(true); }, 520);
    const b = window.setTimeout(onDone, 1500);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [onMid, onDone]);
  return (
    <div className="td-doors" aria-hidden>
      <motion.div className="td-door l" initial={{ x: '-100%' }} animate={{ x: open ? '-101%' : '0%' }} transition={{ duration: open ? 0.85 : 0.5, ease: [0.7, 0, 0.2, 1] }} />
      <motion.div className="td-door r" initial={{ x: '100%' }} animate={{ x: open ? '101%' : '0%' }} transition={{ duration: open ? 0.85 : 0.5, ease: [0.7, 0, 0.2, 1] }} />
      <motion.div className="td-doors-label td-mono" initial={{ opacity: 0 }} animate={{ opacity: open ? 0 : 1 }} transition={{ duration: 0.3 }}>
        <span className="td-doors-scan" />
        {label}
      </motion.div>
    </div>
  );
}

export default function TeardownBay({ username, onLeave, onDiscuss }: TeardownBayProps) {
  const reduceMotion = Boolean(useReducedMotion());
  const [prefs] = usePrefs();
  const reduce = reduceMotion;
  const ambient = !reduce && prefs.ambient;
  const [state, setState] = useState<TeardownState>(loadState);
  const [phase, setPhase] = useState<Phase>(() => (reduce || introSeen() ? 'hub' : 'intro'));
  const [room, setRoom] = useState<'binary' | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    saveState(state);
  }, [state]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [room, phase]);

  // Escape in a room goes back to the rack.
  useEffect(() => {
    if (!room) return;
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === 'Escape' && !(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) setRoom(null);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [room]);

  const finishIntro = useCallback(() => { markIntroSeen(); setPhase('hub'); }, []);
  const update = useCallback((id: string, patch: Partial<MissionState>) => {
    setState((s) => ({ ...s, binary: { ...s.binary, [id]: { ...(s.binary[id] ?? emptyMission()), ...patch } } }));
  }, []);

  const open = openLayers(state);
  const xp = totalXp(state);
  const rank = rankFor(xp);
  const solved = solvedCount(state);

  const cases: RackCase[] = RACK.map((c) => (c.id === 'binary' ? { ...c, progress: `${solved} / ${MISSIONS.length} TORN DOWN` } : c));

  const openCase = (id: RackCase['id']) => {
    if (id !== 'binary') return;
    if (reduce) { setRoom('binary'); return; }
    setOpening('SPECIMEN 01 · BINARY');
  };
  const doorsMid = useCallback(() => setRoom('binary'), []);
  const doorsDone = useCallback(() => setOpening(null), []);

  return (
    <div className={`td ${ambient ? '' : 'calm'}`}>
      <Backdrop animate={ambient} />
      {ambient && <div className="td-scanline" aria-hidden />}

      {phase === 'intro' ? (
        <AnimatePresence>
          <Intro key="intro" reduce={reduce} onDone={finishIntro} />
        </AnimatePresence>
      ) : (
        <motion.div className="td-wrap" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }}>
          <header className="td-head">
            <div className="td-head-l">
              <button className="td-round" onClick={onLeave} aria-label="Back to home"><ArrowLeft size={18} /></button>
              <div>
                <div className="td-kicker">// REVERSE ENGINEERING LAB</div>
                <h1 className="td-title">The Teardown Bay</h1>
                <p className="td-sub">Sealed objects, taken apart layer by layer. Study one, build a model of how it really works, then prove it.</p>
              </div>
            </div>
            <div className="td-head-r">
              <div className="td-pill">
                <UserAvatar name={username || 'Explorer'} size={34} />
                <div>
                  <div className="td-pill-n">{username || 'Explorer'} · {rank.title}</div>
                  <div className="td-pill-bar"><div role="progressbar" aria-label="Progress to next rank" aria-valuenow={Math.round(rank.pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${rank.pct}%` }} /></div><span>{xp} XP</span></div>
                </div>
              </div>
              {onDiscuss && <button className="td-btn ghost" onClick={onDiscuss}><MessageSquare size={14} /> Live discussion</button>}
            </div>
          </header>

          <AnimatePresence mode="wait">
            {room === 'binary' ? (
              <motion.main key="room" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
                <BinaryRoom state={state} update={update} reduce={reduce} onBack={() => setRoom(null)} />
              </motion.main>
            ) : (
              <motion.main key="hub" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
                <section className="td-hub" aria-label="Specimen rack">
                  <div className="td-hub-top">
                    <LayerStack gap={22} size={120} lit={open} flow={ambient} float={ambient} labels={false} className="td-emblem" />
                    <div className="td-hub-copy">
                      <div className="td-kicker">THE RACK</div>
                      <p className="td-p">Four rooms, four kinds of sealed thing. One case is open. The others are still being assembled.</p>
                      <p className="td-dim td-mono">{LAYER_LINE(open)}</p>
                    </div>
                  </div>
                  <Rack cases={cases} reduce={!ambient} onOpen={openCase} />
                  <ImportedSpecimens />
                </section>
              </motion.main>
            )}
          </AnimatePresence>
        </motion.div>
      )}

      {opening && <CaseDoors label={`OPENING ${opening}`} onMid={doorsMid} onDone={doorsDone} />}
    </div>
  );
}

const LAYER_LINE = (o: Record<string, boolean>) => (['shell', 'logic', 'memory', 'core'] as const).map((l) => `${l.toUpperCase()} ${o[l] ? '●' : '○'}`).join('   ');
