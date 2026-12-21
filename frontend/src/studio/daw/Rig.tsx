import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Engine, StudioClock } from '../audio';
import { TRACKS } from '../audio';
import { GuideLink } from '../Guide';
import { STARTERS, starterEdits, type Grid } from '../patternGen';
import type { StudioSend } from '../studioApi';
import { keyLabel, type Key } from '../theory';
import { Auditioner } from './audition';
import { rankSimilar, semitoneToKey } from './features';
import * as H from './hotswap';
import { clampOctave, clampVel, keyToPitch, REPEAT_DIVS, secondsToNextRepeat } from './jamKeys';
import { JamPanel } from './JamPanel';
import { library, type Sound } from './library';
import { getLive, startRig, type RigLive } from './live';
import { LoggerPanel } from './LoggerPanel';
import { RackPanel } from './RackPanel';
import { SignalPanel } from './SignalPanel';
import { SoundBrowser, type Row } from './SoundBrowser';
import { emptyQuery, filterSounds, rollKit, type Query } from './soundQuery';
import { MacroSynth } from './synth';
import { DEFAULT_MACROS, type Macros } from './synthMap';

type Tab = 'sounds' | 'jam' | 'rack' | 'signal' | 'logger';
const TABS: { id: Tab; label: string }[] = [
  { id: 'sounds', label: 'Sounds' },
  { id: 'jam', label: 'Jam' },
  { id: 'rack', label: 'Rack' },
  { id: 'signal', label: 'Signal' },
  { id: 'logger', label: 'Logger' },
];
const TONAL: string[] = ['pluck', 'keys', 'lead', 'pad', 'bass', '808'];

interface Props {
  boarded: boolean;
  engine: Engine;
  bpm: number;
  clock: StudioClock;
  roomKey: Key;
  isHost: boolean;
  canEdit: boolean;
  playing: boolean;
  grid: Grid;
  send: StudioSend;
  animate: boolean;
}

/** Rig: the DAW layer of the studio. A sound browser with hot-swap, a playable synth, an effects rack, the signal map and an audio logger. */
export function Rig(props: Props) {
  const { boarded, engine, bpm, clock, roomKey, isHost, canEdit, playing, grid, send, animate } = props;
  const [tab, setTab] = useState<Tab>('sounds');
  const [armed, setArmed] = useState(false);
  const [live, setLive] = useState<RigLive | null>(getLive());
  const [err, setErr] = useState('');
  const [version, setVersion] = useState(0);

  const [query, setQuery] = useState<Query>(emptyQuery);
  const [similarId, setSimilarId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hs, setHs] = useState<H.HotSwapState>(H.initial);
  const [target, setTargetState] = useState(0);
  const [cueVol, setCueVol] = useState(0.8);
  const [autoKey, setAutoKey] = useState(true);
  const [rollNote, setRollNote] = useState<string | null>(null);
  const [rollPattern, setRollPattern] = useState(false);

  const [macros, setMacros] = useState<Macros>(DEFAULT_MACROS);
  const [octave, setOctave] = useState(4);
  const [velocity, setVelocity] = useState(100);
  const [repeat, setRepeat] = useState(false);
  const [div, setDiv] = useState('1/16');
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());

  const aud = useRef<Auditioner | null>(null);
  const synth = useRef<MacroSynth | null>(null);
  const heldNotes = useRef(new Map<string, { pitch: number; next: number }>());
  const starterTimer = useRef(0);

  /* ---- library and audio power-up ------------------------------------------------------------ */
  useEffect(() => {
    void library.init();
    return library.subscribe(() => setVersion((v) => v + 1));
  }, []);
  useEffect(() => {
    if (!boarded) return;
    let dead = false;
    startRig().then((l) => !dead && setLive(l), (e) => !dead && setErr(e instanceof Error ? e.message : 'The rack could not start.'));
    return () => { dead = true; };
  }, [boarded]);
  useEffect(() => {
    if (!live) return;
    aud.current = new Auditioner(live.host);
    return () => aud.current?.stop();
  }, [live]);
  useEffect(() => aud.current?.setVolume(cueVol), [cueVol, live]);
  useEffect(() => () => { synth.current?.dispose(); window.clearInterval(starterTimer.current); }, []);

  const getSynth = useCallback(() => {
    if (!synth.current && live) {
      synth.current = new MacroSynth(live.host);
      synth.current.setMacros(macros);
      synth.current.setBpm(bpm);
    }
    return synth.current;
  }, [live, macros, bpm]);
  useEffect(() => synth.current?.setMacros(macros), [macros]);
  useEffect(() => synth.current?.setBpm(bpm), [bpm]);

  /* ---- the sound list ------------------------------------------------------------------------ */
  const sounds = library.sounds;
  const similar = similarId ? library.get(similarId) ?? null : null;
  const listFor = useCallback(
    (roles: string[] | null): Row[] => {
      const q: Query = roles && !query.roles.length ? { ...query, roles: roles as Query['roles'] } : query;
      const base = filterSounds(sounds, q);
      if (!similar) return base.map((sound) => ({ sound }));
      const keep = new Set(base.map((s) => s.id));
      return rankSimilar(similar, sounds).filter((r) => keep.has(r.item.id)).map((r) => ({ sound: r.item, score: (r.score + 1) / 2 }));
    },
    // `version` changes when the library does (sounds is a stable array that is mutated in place)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sounds, query, similar, version],
  );
  const rows = useMemo(() => listFor(hs.active && hs.target != null ? H.TRACK_ROLES[hs.target]! : null), [listFor, hs.active, hs.target]);

  // while hot-swapping, the stepping list follows the filters
  const rowIds = rows.map((r) => r.sound.id).join('|');
  useEffect(() => {
    setHs((h) => {
      if (!h.active || h.target == null) return h;
      const ids = rowIds ? rowIds.split('|') : [];
      const cur = h.held[h.target] ?? null;
      return { ...h, candidates: ids, index: cur ? ids.indexOf(cur) : -1 };
    });
  }, [rowIds]);

  /* ---- hot-swap and audition ------------------------------------------------------------------ */
  const setOnTrack = useCallback(
    (track: number, id: string | null, preview: boolean) => {
      const s = id ? library.get(id) : null;
      engine.setOverride(track, s ? { buffer: s.buffer, gain: s.gain } : null);
      if (s) library.bumpUse(s.id);
      if (s && preview && !playing && boarded) engine.preview(track, 0, 100);
    },
    [engine, playing, boarded],
  );
  const run = useCallback(
    (e: H.Effect) => {
      if (e.kind === 'load') setOnTrack(e.track, e.id, true);
      else if (e.kind === 'restore') setOnTrack(e.track, e.id, false);
    },
    [setOnTrack],
  );
  const audition = useCallback(
    (s: Sound) => {
      setSelectedId(s.id);
      const semitones = autoKey && s.pitchClass != null && TONAL.includes(s.role) ? semitoneToKey(s.pitchClass, roomKey.root) : 0;
      aud.current?.play(s.buffer, { gain: s.gain, semitones });
    },
    [autoKey, roomKey.root],
  );

  const enterHs = useCallback(
    (track: number) => {
      const ids = listFor(H.TRACK_ROLES[track]!).map((r) => r.sound.id);
      setHs((h) => H.enter(h, track, ids));
    },
    [listFor],
  );
  const toggleHs = useCallback(() => {
    if (hs.active) setHs((h) => H.commit(h));
    else enterHs(target);
  }, [hs.active, enterHs, target]);
  const step = useCallback(
    (d: 1 | -1) => {
      const r = H.step(hs, d);
      setHs(r.st);
      run(r.effect);
      if (r.effect.kind === 'load') setSelectedId(r.effect.id);
    },
    [hs, run],
  );
  const revert = useCallback(() => {
    const r = H.revert(hs);
    setHs(r.st);
    run(r.effect);
  }, [hs, run]);
  const setTarget = (t: number) => {
    setTargetState(t);
    if (hs.active) {
      setHs((h) => H.enter(H.commit(h), t, listFor(H.TRACK_ROLES[t]!).map((r) => r.sound.id)));
    }
  };
  const loadOnTarget = (s: Sound) => {
    audition(s);
    const t = hs.active && hs.target != null ? hs.target : target;
    setHs((h) => ({ ...h, held: { ...h.held, [t]: s.id }, index: h.active ? h.candidates.indexOf(s.id) : h.index }));
    setOnTrack(t, s.id, true);
  };
  const clearTrack = (t: number) => {
    const r = H.clearTrack(hs, t);
    setHs(r.st);
    run(r.effect);
  };
  const onSelect = (s: Sound) => {
    if (hs.active && hs.target != null && hs.candidates.includes(s.id)) {
      setHs((h) => ({ ...h, index: h.candidates.indexOf(s.id), held: { ...h.held, [h.target as number]: s.id } }));
      setOnTrack(hs.target, s.id, true);
      setSelectedId(s.id);
    } else audition(s);
  };

  /* ---- roll kit ------------------------------------------------------------------------------- */
  const roll = () => {
    const { mood, picks } = rollKit(sounds);
    const held2: Record<number, string | null> = { ...hs.held };
    for (const [t, id] of Object.entries(picks)) {
      held2[Number(t)] = id;
      setOnTrack(Number(t), id, false);
    }
    setHs((h) => ({ ...h, held: held2 }));
    let note = `Rolled a ${mood} kit: ${Object.entries(picks).map(([t, id]) => `${TRACKS[Number(t)]?.label} ${library.get(id)?.name}`).join(', ')}.`;
    if (canEdit && rollPattern) {
      const st = STARTERS[Math.floor(Math.random() * STARTERS.length)]!;
      const edits = starterEdits(grid, st.id);
      let i = 0;
      window.clearInterval(starterTimer.current);
      starterTimer.current = window.setInterval(() => {
        const e = edits[i++];
        if (e) send(e.type, e.payload);
        if (i >= edits.length) window.clearInterval(starterTimer.current);
      }, 50);
      note += ` The room's drums were replaced with ${st.label}.`;
    }
    if (isHost && !playing) send('transport', { playing: true });
    setRollNote(note);
  };

  const importFiles = async (files: File[]) => {
    const r = await library.importFiles(files);
    const parts = [`Added ${r.added}.`];
    if (r.duplicates) parts.push(`${r.duplicates} already in the library.`);
    if (r.rejected.length) parts.push(`Skipped: ${r.rejected.join('; ')}.`);
    return parts.join(' ');
  };

  /* ---- the computer keyboard ------------------------------------------------------------------ */
  const latest = useRef({ hs, playing, isHost, octave, velocity, repeat, div, bpm, roomKey });
  latest.current = { hs, playing, isHost, octave, velocity, repeat, div, bpm, roomKey };
  const fns = useRef({ toggleHs, step, revert, getSynth });
  fns.current = { toggleHs, step, revert, getSynth };

  useEffect(() => {
    if (!armed) return;
    const notes = heldNotes.current;
    const typing = (t: EventTarget | null, code: string) => {
      if (!(t instanceof HTMLElement)) return false;
      if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
      if (t.tagName === 'INPUT') {
        const type = (t as HTMLInputElement).type;
        if (type === 'range') return code.startsWith('Arrow') || code === 'Home' || code === 'End';
        return type !== 'checkbox' && type !== 'button';
      }
      // a focused button keeps its own Space and Enter
      return (t.tagName === 'BUTTON' || t.tagName === 'A') && (code === 'Space' || code === 'Enter');
    };
    const syncHeld = () => setHeld(new Set(notes.keys()));
    const releaseAll = () => {
      notes.clear();
      synth.current?.allOff();
      syncHeld();
    };
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target, e.code)) return;
      const L = latest.current;
      const F = fns.current;
      switch (e.code) {
        case 'Space':
          if (L.isHost) { e.preventDefault(); send('transport', { playing: !L.playing }); }
          return;
        case 'KeyQ':
          if (!e.repeat) { e.preventDefault(); F.toggleHs(); }
          return;
        case 'ArrowUp':
        case 'ArrowDown':
          if (L.hs.active) { e.preventDefault(); F.step(e.code === 'ArrowDown' ? 1 : -1); }
          return;
        case 'Enter':
          if (L.hs.active) { e.preventDefault(); setHs((h) => H.commit(h)); }
          return;
        case 'Escape':
          if (L.hs.active) { e.preventDefault(); F.revert(); }
          return;
        case 'KeyZ': setOctave((o) => clampOctave(o - 1)); return;
        case 'KeyX': setOctave((o) => clampOctave(o + 1)); return;
        case 'KeyC': setVelocity((v) => clampVel(v - 10)); return;
        case 'KeyV': setVelocity((v) => clampVel(v + 10)); return;
      }
      const pitch = keyToPitch(e.code, L.octave, L.roomKey);
      if (pitch == null || e.repeat || notes.has(e.code)) return;
      const s = F.getSynth();
      if (!s || !live) return;
      e.preventDefault();
      s.noteOn(pitch, L.velocity);
      const perBeat = REPEAT_DIVS.find((d) => d.id === L.div)?.perBeat ?? 4;
      const now = live.host.ctx.currentTime;
      let next = now + secondsToNextRepeat(clock.beat(), L.bpm, perBeat);
      if (next - now < 0.02) next += 60 / L.bpm / perBeat;
      notes.set(e.code, { pitch, next });
      syncHeld();
    };
    const up = (e: KeyboardEvent) => {
      const n = notes.get(e.code);
      if (!n) return;
      notes.delete(e.code);
      synth.current?.noteOff(n.pitch);
      syncHeld();
    };
    // note repeat: schedule hits slightly ahead, on the clock's grid
    const timer = window.setInterval(() => {
      const L = latest.current;
      if (!L.repeat || !live || !notes.size) return;
      const s = synth.current;
      const perBeat = REPEAT_DIVS.find((d) => d.id === L.div)?.perBeat ?? 4;
      const stepSec = 60 / L.bpm / perBeat;
      const horizon = live.host.ctx.currentTime + 0.1;
      for (const n of notes.values()) {
        let guard = 0;
        while (n.next < horizon && guard++ < 8) {
          s?.noteOn(n.pitch, L.velocity, n.next, stepSec * 0.8);
          n.next += stepSec;
        }
      }
    }, 25);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', releaseAll);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', releaseAll);
      window.clearInterval(timer);
      releaseAll();
    };
  }, [armed, live, clock, send]);

  const kl = keyLabel(roomKey);
  return (
    <section id="sp-rig" className="sp-panel dw-rig" aria-label="Rig: sound browser, jam keys, effects rack, signal map and audio logger">
      <header className="sp-panel-h">
        <span className="sp-idx" aria-hidden="true">04</span>
        <h2>Rig</h2>
        <GuideLink topic="rig" />
        <span className="sp-sub">The DAW layer: browse and hot-swap sounds, jam on your keyboard, shape the master, and catch happy accidents.</span>
      </header>

      <div className="dw-top">
        <div className="dw-tabs" role="tablist" aria-label="Rig sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" id={`dw-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`dw-pane-${t.id}`} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>
        <button
          type="button"
          className={`dw-arm${armed ? ' on' : ''}`}
          aria-pressed={armed}
          disabled={!boarded}
          onClick={(e) => { setArmed((a) => !a); e.currentTarget.blur(); }}
          title="While armed, the computer keyboard plays notes and runs hot-swap. It stays off otherwise so typing in chat is never hijacked."
        >
          {armed ? '● KEYS LIVE' : '○ Arm keys'}
        </button>
      </div>
      {err && <p className="dw-note warn" role="alert">{err}</p>}

      <div role="tabpanel" id={`dw-pane-${tab}`} aria-labelledby={`dw-tab-${tab}`} className="dw-pane">
        {tab === 'sounds' && (
          <SoundBrowser
            rows={rows} total={sounds.length} ready={library.ready} boarded={boarded}
            query={query} setQuery={setQuery} similarTo={similar} setSimilarTo={(s) => setSimilarId(s ? s.id : null)}
            selectedId={selectedId} onSelect={onSelect}
            hs={hs} target={target} setTarget={setTarget} onToggleHs={toggleHs} onStep={step}
            onCommit={() => setHs((h) => H.commit(h))} onRevert={revert} onLoad={loadOnTarget} onClearTrack={clearTrack}
            onToggleFav={(id) => library.toggleFav(id)} onImport={importFiles} onRoll={roll} canEdit={canEdit} rollNote={rollNote}
            rollPattern={rollPattern} setRollPattern={setRollPattern}
            cueVol={cueVol} setCueVol={setCueVol} autoKey={autoKey} setAutoKey={setAutoKey} keyLabel={kl}
          />
        )}
        {tab === 'jam' && <JamPanel macros={macros} setMacros={setMacros} octave={octave} velocity={velocity} repeat={repeat} setRepeat={setRepeat} div={div} setDiv={setDiv} held={held} scaleLock={roomKey.lock} keyLabel={kl} armed={armed} boarded={boarded} />}
        {tab === 'rack' && <RackPanel boarded={boarded} animate={animate} bpm={bpm} />}
        {tab === 'signal' && <SignalPanel />}
        {tab === 'logger' && <LoggerPanel boarded={boarded} />}
      </div>
    </section>
  );
}
