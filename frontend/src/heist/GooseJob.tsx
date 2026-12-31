import { useCallback, useEffect, useState } from 'react';
import { API_URL } from '../components/authApi';
import { Embo } from '../mascot/Embo';
import { Jolt } from '../mascot/Jolt';
import { Sprig } from '../mascot/Sprig';
import './goose.css';

type Msg = { From: string; Text: string };
type View = {
  id: string; me: string; mate: string; online: boolean; role: 'inside' | 'voice'; secret: string; code?: string;
  chapter: number; chapters: number; stamps: number; ready: boolean; done: boolean;
  names: Record<string, string>; looks: Record<string, string>; cover: string; coverBy: string; coverOk: boolean;
  covers: string[]; disguises: string[]; blunder: string; seq: number; event: string; good: boolean;
  chat: Msg[] | null; notes: Msg[] | null; moves?: string[]; picked?: boolean; best?: Record<string, string>;
  scene?: { id: string; title: string; text: string; options: string[]; ask: string; misses: number };
};
type Crew = { id: string; mate: string; chapter: number; stamps: number };

export default function GooseJob({ token, onLeave }: { token: string; onLeave: () => void }) {
  const [id, setId] = useState('');
  const [v, setV] = useState<View | null>(null);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [error, setError] = useState('');

  const call = useCallback(async (body: Record<string, string>) => {
    const res = await fetch(`${API_URL}/api/heist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error ?? 'Request failed'), { status: res.status });
    return data;
  }, [token]);

  const close = useCallback(() => { setId(''); setV(null); }, []);

  const send = async (op: string, value = '', extra = '') => {
    try {
      setError('');
      const data = await call({ op, id, value, extra, scene: v?.scene?.id ?? '' });
      if (data.gone) close();
      else if (op === 'create' || op === 'join') setId(data.id);
      else setV(data);
    } catch (e) { setError((e as Error).message); }
  };

  // Poll the private view. A dropped connection simply resumes here.
  useEffect(() => {
    if (!id) { call({ op: 'list' }).then((d) => setCrews(d.crews)).catch((e) => setError(e.message)); return; }
    let live = true;
    let timer = 0;
    const tick = async () => {
      try {
        const data = await call({ op: 'view', id });
        if (live) { setV(data); setError(''); }
      } catch (e) {
        if (!live) return;
        setError((e as Error).message);
        if ((e as { status?: number }).status === 404) return close();
      }
      if (live) timer = window.setTimeout(tick, 2500);
    };
    void tick();
    return () => { live = false; window.clearTimeout(timer); };
  }, [id, call, close]);

  return (
    <main className={`gj ${v?.ready && !v.done ? `gj-${v.role}` : ''}`}>
      <header>
        <h1>The Goose Job</h1>
        <button onClick={id ? close : onLeave}>{id ? 'Leave for now' : 'Back home'}</button>
      </header>
      {error && <p role="alert" className="gj-error">{error}</p>}
      {!id && <Door crews={crews} send={send} open={setId} />}
      {v && <Job v={v} send={send} />}
    </main>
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
