import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClientMsgType, RtcSignal, StateView } from '../game/types';
import { useVoice } from '../game/voice/useVoice';
import { Poster, SceneArt } from './Art';
import { API_URL } from '../components/authApi';
import { Embo } from '../mascot/Embo';
import { Jolt } from '../mascot/Jolt';
import { Sprig } from '../mascot/Sprig';
import './goose.css';

type Msg = { From: string; Text: string };
type Voice = { On: boolean; Mic: boolean };
type View = {
  xp: number; streak?: { streak: number; best: number; xp: number; active_today: boolean };
  voice: { me: Voice; mate: Voice }; signals: RtcSignal[] | null;
  id: string; me: string; mate: string; online: boolean; role: 'inside' | 'voice'; secret: string; code?: string;
  chapter: number; chapters: number; stamps: number; ready: boolean; done: boolean;
  names: Record<string, string>; looks: Record<string, string>; cover: string; coverBy: string; coverOk: boolean;
  covers: string[]; disguises: string[]; blunder: string; seq: number; event: string; good: boolean;
  chat: Msg[] | null; notes: Msg[] | null; moves?: string[]; picked?: boolean; best?: Record<string, string>;
  scene?: { id: string; title: string; text: string; options: string[]; ask: string; misses: number };
};
type Crew = { id: string; mate: string; chapter: number; stamps: number };

export default function GooseJob({ token, onLeave }: { token: string; onLeave: () => void }) {
  const [id, setId] = useState(() => localStorage.getItem('gj-crew') ?? '');
  const rtc = useRef<((s: RtcSignal) => void) | null>(null);
  const onRtc = useCallback((fn: (s: RtcSignal) => void) => { rtc.current = fn; return () => { rtc.current = null; }; }, []);
  // Every server answer goes through here, so no voice signal is lost.
  const apply = useCallback((d: View) => { setV(d); d.signals?.forEach((s) => rtc.current?.(s)); }, []);
  const [v, setV] = useState<View | null>(null);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [error, setError] = useState('');

  const call = useCallback(async (body: Record<string, unknown>) => {
    const res = await fetch(`${API_URL}/api/heist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Request failed'), { status: res.status });
    return data;
  }, [token]);

  const close = useCallback(() => { localStorage.removeItem('gj-crew'); setId(''); setV(null); }, []);

  const send = async (op: string, value = '', extra = '') => {
    try {
      setError('');
      const data = await call({ op, id, value, extra, scene: v?.scene?.id ?? '' });
      if (data.gone) close();
      else if (op === 'create' || op === 'join') setId(data.id);
      else apply(data);
    } catch (e) { setError((e as Error).message); }
  };

  // Poll the private view. A dropped connection simply resumes here.
  useEffect(() => {
    if (!id) { call({ op: 'list' }).then((d) => setCrews(d.crews)).catch((e) => setError(e.message)); return; }
    localStorage.setItem('gj-crew', id);
    let live = true;
    let timer = 0;
    const tick = async () => {
      try {
        const data = await call({ op: 'view', id });
        if (live) { apply(data); setError(''); }
      } catch (e) {
        if (!live) return;
        setError((e as Error).message);
        if ((e as { status?: number }).status === 404) return close();
      }
      if (live) timer = window.setTimeout(tick, 1500);
    };
    void tick();
    return () => { live = false; window.clearTimeout(timer); };
  }, [id, call, close, apply]);

  return (
    <main className={`gj ${v?.ready && !v.done ? `gj-${v.role}` : ''}`}>
      <header>
        <h1>The Goose Job</h1>
        <button onClick={id ? close : onLeave}>{id ? 'Leave for now' : 'Back home'}</button>
      </header>
      {error && <p role="alert" className="gj-error">{error}</p>}
      {!id && <Door crews={crews} send={send} open={setId} />}
      {v && (
        <>
          <Talk key={v.id} v={v} onRtc={onRtc} post={(body) => { call({ ...body, id }).then(apply).catch((e) => setError(e.message)); }} />
          <Job v={v} send={send} />
        </>
      )}
    </main>
  );
}

function Talk({ v, post, onRtc }: { v: View; post: (b: Record<string, unknown>) => void; onRtc: (fn: (s: RtcSignal) => void) => () => void }) {
  const state = useMemo(() => {
    const player = (name: string, x: Voice, connected: boolean) => ({ name, connected, voice: { on: x.On, mic: x.Mic, cam: false } });
    return { map: { voice: true }, you: v.me, players: [player(v.me, v.voice.me, true), player(v.mate, v.voice.mate, v.online)] } as unknown as StateView;
  }, [v.me, v.mate, v.online, v.voice.me.On, v.voice.me.Mic, v.voice.mate.On, v.voice.mate.Mic]);
  const send = (type: ClientMsgType, payload?: unknown) => {
    const p = (payload ?? {}) as Record<string, unknown>;
    if (type === 'voice') post({ op: 'voice', on: p.on, mic: p.mic });
    if (type === 'rtc') post({ op: 'rtc', kind: p.kind, sdp: p.sdp });
  };
  const voice = useVoice({ state, send, onRtc });
  if (!v.mate || !voice.supported) return null;
  return (
    <div className="gj-row gj-voicebar">
      {!voice.joined ? (
        <button disabled={voice.busy} onClick={() => void voice.join()}>{voice.canSend ? 'Join voice' : 'Listen in'}</button>
      ) : (
        <>
          <button aria-pressed={voice.mic} onClick={voice.toggleMic}>{voice.mic ? 'Mute mic' : 'Unmute mic'}</button>
          <button onClick={voice.leave}>Leave voice</button>
        </>
      )}
      {voice.audioBlocked && <button onClick={voice.enableAudio}>Tap for sound</button>}
      <span role="status">{voice.error ?? (v.voice.mate.On ? `Partner is in voice${voice.speaking[v.mate] ? ', talking' : ''}` : 'Partner is not in voice')}</span>
    </div>
  );
}

type Send = (op: string, value?: string, extra?: string) => void;

function Line({ label, button, onSend, max = 200 }: { label: string; button: string; onSend: (t: string) => void; max?: number }) {
  const [text, setText] = useState('');
  return (
    <form className="gj-row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSend(text); setText(''); } }}>
      <input aria-label={label} placeholder={label} maxLength={max} value={text} onChange={(e) => setText(e.target.value)} />
      <button>{button}</button>
    </form>
  );
}

function Door({ crews, send, open }: { crews: Crew[]; send: Send; open: (id: string) => void }) {
  return (
    <section>
      <p>A pompous collector has taken the town’s golden goose. It takes exactly two to steal it back.</p>
      <button className="gj-gold" onClick={() => send('create')}>Start a new crew</button>
      <Line label="Invite code from a friend" button="Join crew" max={8} onSend={(t) => send('join', t)} />
      {crews.map((c) => (
        <button key={c.id} onClick={() => open(c.id)}>
          Continue with {c.mate || 'an empty seat'}: chapter {c.chapter}, {c.stamps} stamps
        </button>
      ))}
    </section>
  );
}

function Job({ v, send }: { v: View; send: Send }) {
  const [name, setName] = useState('');
  const [look, setLook] = useState('');
  const who = (user: string) => v.names[user] || user;
  const danger = (op: 'delete' | 'block', ask: string) => (
    <button onClick={() => window.confirm(ask) && send(op)}>{op === 'delete' ? 'Delete our history' : 'Block'}</button>
  );

  if (v.code) {
    return (
      <section>
        <p>Send your friend this invite code. They enter it in the same room.</p>
        <p className="gj-code">{v.code}</p>
        {danger('delete', 'Delete this crew?')}
      </section>
    );
  }
  const Mascot = v.event && !v.good ? Jolt : (v.scene?.misses ?? 0) >= 2 ? Sprig : Embo;
  return (
    <>
      <p className="gj-status">
        Chapter {v.chapter}. You are {who(v.me)}, {v.role === 'inside' ? 'the Inside' : 'the Voice'}. Partner: {who(v.mate)},{' '}
        {v.online ? 'connected' : 'away (the job waits)'}.
      </p>
      <p className="gj-xp">
        <span>Crew XP {v.xp}</span>
        {v.streak && <><span>Your XP {v.streak.xp}</span><span>🔥 {v.streak.streak}-day streak (best {v.streak.best})</span>
          {!v.streak.active_today && <span>Clear a move to count today</span>}</>}
      </p>
      {v.event && <p key={v.seq} className={`gj-flash ${v.good ? '' : 'bad'}`} role="status">{v.event}</p>}

      {!v.ready && (
        <section>
          <h2>Plan the job</h2>
          <div className="gj-row">
            <button onClick={() => send('roles', 'inside')}>I go inside</button>
            <button onClick={() => send('roles', 'voice')}>I take the van</button>
            <button onClick={() => send('roles', 'random')}>Draw roles</button>
          </div>
          <h3>Give your partner an identity</h3>
          <input aria-label="Partner codename" placeholder="Their codename" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
          <select aria-label="Partner disguise" value={look} onChange={(e) => setLook(e.target.value)}>
            <option value="">Choose their disguise</option>
            {v.disguises.map((d) => <option key={d}>{d}</option>)}
          </select>
          <button disabled={!name.trim() || !look} onClick={() => send('dress', name, look)}>Issue identity</button>
          {v.looks[v.me] && <p>Your partner named you {v.names[v.me]}. Disguise: {v.looks[v.me]}.</p>}
          <h3>Agree on a cover story</h3>
          {v.covers.map((c) => (
            <button key={c} className={v.cover === c ? 'gj-on' : ''} onClick={() => send('cover', c)}>{c}</button>
          ))}
          {v.cover && <p>{v.coverOk ? 'You both agreed. Remember it.' : v.coverBy === v.me ? 'Waiting for your partner to tap the same story.' : 'Your partner suggests this one. Tap it to agree.'}</p>}
          <button className="gj-gold" disabled={!v.coverOk || !v.names[v.me] || !v.names[v.mate]} onClick={() => send('start')}>Start the job</button>
        </section>
      )}

      {v.scene && (
        <section key={v.scene.id} className="gj-scene">
          <SceneArt scene={v.scene.id} role={v.role} />
          <h2>{v.scene.title}</h2>
          <p>{v.scene.text}</p>
          {v.scene.options.length ? (
            <div className="gj-options">
              {v.scene.options.map((o) => <button key={o} disabled={!v.online} onClick={() => send('choose', o)}>{o}</button>)}
            </div>
          ) : <p>Your partner makes this move. Tell them what you know.</p>}
          <details>
            <summary>A quiet question (skip it if you like)</summary>
            <p>{v.scene.ask}</p>
            <Line label="Your answer" button="Share answer" onSend={(t) => send('note', t)} />
          </details>
          <details><summary>Your private secret</summary><p>{v.secret}</p></details>
        </section>
      )}

      {v.done && (
        <section className="gj-poster">
          <h2>Wanted</h2>
          <Poster />
          <p>{who(v.me)} and {who(v.mate)}, for the theft of one golden goose.</p>
          <p>“{v.cover}”</p>
          <p aria-label={`${v.stamps} stamps`}>{Array.from({ length: v.stamps }, (_, i) => <span key={i} className="gj-stamp">Chapter {i + 1}</span>)}</p>
          {v.blunder && <p>Biggest blunder: {v.blunder}.</p>}
          {!v.picked && <><p>Secretly pick your partner’s best move.</p>{v.moves?.map((m) => <button key={m} onClick={() => send('best', m)}>{m}</button>)}</>}
          {v.picked && !v.best && <p>Sealed. Waiting for your partner.</p>}
          {v.best && Object.entries(v.best).map(([by, move]) => <p key={by}>{who(by)} picked: {move}</p>)}
          {v.best && v.chapter < v.chapters && (
            <>
              <p>A note slides under the van door: “Someone saw your faces.” The goose is gone again.</p>
              <button className="gj-gold" onClick={() => send('next')}>Swap roles and continue</button>
              <p>Or come back another day. Your crew is saved.</p>
            </>
          )}
        </section>
      )}

      <aside aria-hidden="true"><Mascot pose={v.good ? 'idle' : 'surprised'} /></aside>

      <section>
        <h3>Crew chat</h3>
        {[...(v.notes ?? []), ...(v.chat ?? [])].map((m, i) => <p key={i}><b>{who(m.From)}:</b> {m.Text}</p>)}
        <Line label="Message your partner" button="Send" onSend={(t) => send('chat', t)} />
      </section>

      <footer className="gj-row">
        <button onClick={() => { const why = window.prompt('What happened?'); if (why) send('report', why); }}>Report</button>
        {danger('block', 'Block your partner? This closes the story and erases it.')}
        {danger('delete', 'Delete the shared history for both of you?')}
      </footer>
    </>
  );
}
