import { useEffect, useState } from 'react';
import { Starfield } from '../components/Starfield';
import { loadPrefs } from '../hooks/usePrefs';
import { Deck } from './Deck';
import { CODE_RE } from '../router/routes';
import { createStudio, forgetStudio, myStudios, quickStudio, studioInvites, type Invite, type SavedStudio } from './studioApi';
import './studio.css';
import './console.css';
import './scifi.css';
import './daw/daw.css';

interface Props {
  onExit: () => void;
  onAuthExpired: () => void;
  /** Open straight into this studio (an invite, or a code). Only used when the code is not controlled. */
  initialCode?: string | null;
  /**
   * Controlled mode, used by the router: `code` is the studio in the URL (/studio/:code) and
   * `onCodeChange` is asked to move to another one, or back to the lobby with null.
   */
  code?: string | null;
  onCodeChange?: (code: string | null, opts?: { replace?: boolean }) => void;
}

/** Starship Studio: the lobby (find or make a session) and, once you are in, the deck. */
export function StudioLab({ onExit, onAuthExpired, initialCode, code: codeProp, onCodeChange }: Props) {
  const [ownCode, setOwnCode] = useState<string | null>(initialCode ?? null);
  const controlled = onCodeChange !== undefined;
  const code = controlled ? (codeProp ?? null) : ownCode;
  const setCode = (c: string | null, opts?: { replace?: boolean }) => (controlled ? onCodeChange?.(c, opts) : setOwnCode(c));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [invites, setInvites] = useState<Invite[]>([]);
  const [mine, setMine] = useState<SavedStudio[]>([]);
  const [asking, setAsking] = useState<string | null>(null);

  useEffect(() => {
    if (code) return;
    let live = true;
    studioInvites().then((i) => live && setInvites(i)).catch(() => undefined);
    myStudios().then((m) => live && setMine(m)).catch(() => undefined);
    return () => void (live = false);
  }, [code]);

  const go = async (make: () => Promise<string>) => {
    setBusy(true);
    setErr(null);
    try {
      setCode(await make());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (code) {
    // Leaving replaces the entry, so the Back button does not walk you straight back into the session.
    return <Deck key={code} code={code} onLeave={() => setCode(null, { replace: true })} onAuthExpired={onAuthExpired} />;
  }
  const prefs = loadPrefs();
  return (
    <div className="sp-root sp-center">
      {prefs.starfield && <Starfield />}
      <div className="sp-nebula" aria-hidden="true" />
      <div className="sp-card sp-lobby">
        <h1>Starship Studio</h1>
        <p className="sp-sub">Beats are born here, voices are layered, and nobody leaves until the track is done.</p>
        {invites.map((i) => (
          <button key={i.code} type="button" className="sp-btn big invite" disabled={busy} onClick={() => setCode(i.code)}>
            {i.from} invited you to a private session
          </button>
        ))}
        {mine.length > 0 && (
          <div className="sp-saved" aria-label="Your saved studios">
            <h2>Your studios</h2>
            <p className="sp-sub">Kept for you, with everything in them, until you delete them.</p>
            {mine.map((s) => (
              <div key={s.code} className="sp-saved-row">
                <button type="button" className="sp-btn" disabled={busy} onClick={() => setCode(s.code)}>
                  Open {s.private ? 'private' : 'public'} studio · {s.bpm} BPM · {s.notes} notes · {s.takes} {s.takes === 1 ? 'take' : 'takes'}
                  <small> · {new Date(s.updated).toLocaleString()}</small>
                </button>
                {asking === s.code ? (
                  <>
                    <button type="button" className="sp-btn danger" disabled={busy} onClick={() => void (async () => {
                      setBusy(true);
                      try { await forgetStudio(s.code); setMine((m) => m.filter((x) => x.code !== s.code)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); setAsking(null); }
                    })()}>Delete for good</button>
                    <button type="button" className="sp-btn" onClick={() => setAsking(null)}>Keep</button>
                  </>
                ) : (
                  <button type="button" className="sp-btn" aria-label={`Delete studio ${s.code}`} onClick={() => setAsking(s.code)}>Delete</button>
                )}
              </div>
            ))}
          </div>
        )}
        <button type="button" className="sp-btn big" disabled={busy} onClick={() => void go(quickStudio)}>Quick join</button>
        <div className="sp-rec-row">
          <button type="button" className="sp-btn" disabled={busy} onClick={() => void go(() => createStudio(false))}>New public studio</button>
          <button type="button" className="sp-btn" disabled={busy} onClick={() => void go(() => createStudio(true))}>New private studio</button>
        </div>
        <form className="sp-rec-row" onSubmit={(e) => { e.preventDefault(); const c = typed.trim().toUpperCase(); if (!c) return; if (!CODE_RE.test(c)) { setErr('That is not a studio code.'); return; } setErr(null); setCode(c); }}>
          <input className="sp-input" placeholder="Studio code" maxLength={12} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Studio code" />
          <button type="submit" className="sp-btn" disabled={!typed.trim()}>Join</button>
        </form>
        {err && <p className="sp-err" role="alert">{err}</p>}
        <button type="button" className="sp-link" onClick={onExit}>← Back home</button>
      </div>
    </div>
  );
}
