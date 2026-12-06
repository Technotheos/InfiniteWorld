import React, { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Lock, Mail, Shuffle, Sparkles, User } from 'lucide-react';
import { AuthShell, ErrorBanner, Field, LinkButton, SubmitButton } from '../components/AuthShell';
import { API_URL, isNetworkError, readError } from '../components/authApi';
import type { StarfieldHandle } from '../components/Starfield';
import { usePrefs } from '../hooks/usePrefs';
import { CHARS, useMascot } from '../mascot';
import { setSession } from '../session';
import {
  COMPANION_IDS,
  INTERESTS,
  LEVELS,
  MIN_PASSWORD,
  VIBES,
  markWelcomeSeen,
  passwordStrength,
  prefsForVibe,
  recommend,
  saveWelcome,
  suggestUsernames,
  validateEmail,
  validatePassword,
  validateUsername,
  type Companion,
  type InterestId,
  type Level,
  type Vibe,
} from './profile';

/**
 * The welcome tour for people without an account: what the app is, a few questions about what they like,
 * then a username, an email and a password. It talks to the same /api/signup and /api/login as the plain
 * forms, so the server rules are unchanged. Nothing is stored until the account exists.
 */

type Step = 'hello' | 'interests' | 'style' | 'name' | 'account' | 'done';
const FLOW: Step[] = ['hello', 'interests', 'style', 'name', 'account'];

interface WelcomeProps {
  /** Go to the sign-in page. */
  onSignIn: () => void;
  /** Use the plain one-page sign-up form instead of the tour. */
  onQuickForm: () => void;
  /** The account exists and the session is set. App decides where to go (a remembered page, or this path). */
  onLaunch: (recommendedPath: string) => void;
}

const STEP_TITLES: Record<Step, { title: string; subtitle: string }> = {
  hello: { title: 'Welcome to InfiniteWorld', subtitle: 'Rooms, games, labs and a music studio, with no fake feed.' },
  interests: { title: 'What are you into?', subtitle: 'Pick anything that sounds fun. You can change your mind later.' },
  style: { title: 'Make it yours', subtitle: 'Three quick choices to set the app up for you.' },
  name: { title: 'Pick a username', subtitle: 'This is how other people will see you.' },
  account: { title: 'Last step: your account', subtitle: 'Use any email address you can sign in with.' },
  done: { title: "You're in", subtitle: 'Your account is ready.' },
};

const chip = (on: boolean) =>
  `w-full text-left rounded-xl border px-3 py-2.5 transition-all outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${
    on ? 'border-sky-400/70 bg-sky-400/10 shadow-[0_0_0_3px_rgba(56,189,248,0.10)]' : 'border-white/10 bg-white/[0.03] hover:border-white/25'
  }`;

const GhostButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3.5 py-2.5 text-sm text-slate-300 transition-colors hover:border-white/25 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
  >
    {children}
  </button>
);

const PrimaryButton: React.FC<{ onClick: () => void; children: React.ReactNode; disabled?: boolean }> = ({ onClick, children, disabled }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-sky-400/30 bg-gradient-to-r from-sky-500 to-indigo-500 py-2.5 text-sm font-semibold text-white shadow-lg shadow-sky-500/25 transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-60 outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
  >
    {children}
    <ArrowRight size={16} />
  </button>
);

export const Welcome: React.FC<WelcomeProps> = ({ onSignIn, onQuickForm, onLaunch }) => {
  const starfield = useRef<StarfieldHandle>(null);
  const mascot = useMascot();
  const [, setPref] = usePrefs();

  const reducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const [step, setStep] = useState<Step>('hello');
  const [interests, setInterests] = useState<InterestId[]>([]);
  const [level, setLevel] = useState<Level | null>(null);
  const [vibe, setVibe] = useState<Vibe>(reducedMotion ? 'calm' : 'full');
  const [companion, setCompanion] = useState<Companion>('embo');
  const [username, setUsername] = useState('');
  const [ideas, setIdeas] = useState<string[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [warping, setWarping] = useState(false);
  const [granted, setGranted] = useState<{ token: string; username: string; expiresIn: number } | null>(null);

  const mission = recommend(interests, level);
  const position = FLOW.indexOf(step);

  const go = (s: Step) => {
    setError('');
    setStep(s);
  };

  const toggleInterest = (id: InterestId) =>
    setInterests((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  // The slug appears right away, so the choice feels real.
  const pickCompanion = (c: Companion) => {
    setCompanion(c);
    mascot.collectAll();
    if (c !== 'none') {
      mascot.release(c);
      mascot.say(`${CHARS[c].name} here! I'll be around.`);
    }
  };

  const enterName = () => {
    if (ideas.length === 0) setIdeas(suggestUsernames(interests));
    go('name');
  };

  const nextFromName = () => {
    const problem = validateUsername(username);
    if (problem) return setError(problem);
    go('account');
  };

  const createAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    const problem = validateUsername(username) ?? validateEmail(email) ?? validatePassword(password);
    if (problem) return setError(problem);

    setLoading(true);
    try {
      const signup = await fetch(`${API_URL}/api/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: username.trim(), email: email.trim(), password }),
      });
      if (!signup.ok) throw new Error(await readError(signup, 'Failed to create account.'));

      // The account exists from here on: remember the answers and apply them.
      saveWelcome({ interests, level, vibe, companion });
      markWelcomeSeen();
      const p = prefsForVibe(vibe);
      setPref('starfield', p.starfield);
      setPref('warp', p.warp);
      setPref('ambient', p.ambient);

      // Sign in straight away, so there is no second form. If this fails the account is still fine.
      try {
        const login = await fetch(`${API_URL}/api/login`, {
          method: 'POST',
          credentials: 'include', // lets the browser keep the HttpOnly refresh cookie
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ username: username.trim(), password }),
        });
        const data = login.ok ? await login.json() : null;
        if (data && typeof data.token === 'string' && typeof data.username === 'string') {
          setGranted({ token: data.token, username: data.username, expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 900 });
        }
      } catch {
        /* handled by the "done" step: it offers the sign-in page */
      }
      setPassword('');
      go('done');
    } catch (err) {
      const msg = isNetworkError(err)
        ? 'Cannot reach the server. Check that it is running and try again.'
        : err instanceof Error
          ? err.message
          : 'Registration failed.';
      // A taken username is fixed on the username step; anything else stays here.
      if (/user/i.test(msg) && !/email/i.test(msg)) go('name');
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const launch = async () => {
    if (!granted) return;
    setWarping(true);
    await Promise.race([starfield.current?.warp(), new Promise((resolve) => setTimeout(resolve, 1500))]);
    // The token stays in memory only (see session.ts). Setting it swaps this screen for the app.
    setSession(granted.token, granted.username, granted.expiresIn);
    onLaunch(mission.path);
  };

  const skipToSignIn = () => {
    markWelcomeSeen();
    onSignIn();
  };

  const { title, subtitle } = STEP_TITLES[step];
  const score = passwordStrength(password);

  return (
    <AuthShell
      title={title}
      subtitle={subtitle}
      warping={warping}
      starfieldRef={starfield}
      footer={
        step === 'done' ? undefined : step === 'hello' ? (
          <>
            Already have an account? <LinkButton onClick={skipToSignIn}>Sign in</LinkButton>
          </>
        ) : (
          <>
            Prefer one short form? <LinkButton onClick={onQuickForm}>Skip the tour</LinkButton>
          </>
        )
      }
    >
      {/* progress */}
      {step !== 'done' && (
        <ol className="mb-5 flex gap-1.5" aria-label={`Step ${position + 1} of ${FLOW.length}`}>
          {FLOW.map((s, i) => (
            <li key={s} aria-current={i === position ? 'step' : undefined} className={`h-1 flex-1 rounded-full transition-all duration-500 ${i <= position ? 'bg-sky-400' : 'bg-white/10'}`} />
          ))}
        </ol>
      )}

      <ErrorBanner message={error} />

      <div key={step} style={{ animation: 'lb-rise .45s ease backwards' }} className="space-y-4">
        {step === 'hello' && (
          <>
            <p className="text-sm leading-relaxed text-slate-300">
              InfiniteWorld is a place to <span className="text-white">learn by doing</span>, play with friends and make things together, built as an
              alternative to the fakeness of social media.
            </p>
            <ul className="space-y-2.5 text-sm">
              {[
                ['🧪', 'Hands-on labs', 'Cybersecurity, AI and forensics, one small puzzle at a time.'],
                ['🎮', 'Fair game rooms', 'The server referees everything, so nobody cheats.'],
                ['🎹', 'A shared studio', 'Make beats and melodies live with friends.'],
                ['🤝', 'Real people', 'Friends and chat without likes, feeds or ads.'],
              ].map(([emoji, head, body]) => (
                <li key={head} className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                  <span aria-hidden="true" className="text-lg leading-6">{emoji}</span>
                  <span>
                    <span className="block font-medium text-slate-100">{head}</span>
                    <span className="text-slate-400">{body}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex">
              <PrimaryButton onClick={() => go('interests')}>
                <Sparkles size={16} /> Set me up
              </PrimaryButton>
            </div>
          </>
        )}

        {step === 'interests' && (
          <>
            <div role="group" aria-label="Interests" className="grid gap-2 sm:grid-cols-2">
              {INTERESTS.map((i) => {
                const on = interests.includes(i.id);
                return (
                  <button key={i.id} type="button" aria-pressed={on} onClick={() => toggleInterest(i.id)} className={chip(on)}>
                    <span className="flex items-center gap-2 text-sm font-medium text-slate-100">
                      <span aria-hidden="true">{i.emoji}</span>
                      {i.label}
                      {on && <Check size={14} className="ml-auto text-sky-300" aria-hidden="true" />}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-500">{i.blurb}</span>
                  </button>
                );
              })}
            </div>
            <p className="rounded-xl border border-sky-400/20 bg-sky-400/5 px-3 py-2 text-xs text-sky-100" aria-live="polite">
              {interests.length === 0 ? 'Pick one or more and I will suggest where to start.' : <>We would start you with <strong>{mission.title}</strong>.</>}
            </p>
            <div className="flex gap-2">
              <GhostButton onClick={() => go('hello')}><ArrowLeft size={14} /> Back</GhostButton>
              <PrimaryButton onClick={() => go('style')}>{interests.length === 0 ? 'Skip' : 'Continue'}</PrimaryButton>
            </div>
          </>
        )}

        {step === 'style' && (
          <>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-xs font-medium text-slate-400">How much experience do you have with these topics?</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {LEVELS.map((l) => (
                  <button key={l.id} type="button" aria-pressed={level === l.id} onClick={() => setLevel(l.id)} className={chip(level === l.id)}>
                    <span className="block text-sm font-medium text-slate-100">{l.label}</span>
                    <span className="block text-[11px] text-slate-500">{l.hint}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-xs font-medium text-slate-400">How should it look and move?</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {VIBES.map((v) => (
                  <button key={v.id} type="button" aria-pressed={vibe === v.id} onClick={() => setVibe(v.id)} className={chip(vibe === v.id)}>
                    <span className="block text-sm font-medium text-slate-100">{v.label}</span>
                    <span className="block text-[11px] text-slate-500">{v.hint}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-xs font-medium text-slate-400">Pick a companion for the bottom of the screen</legend>
              <div className="grid grid-cols-4 gap-2">
                {COMPANION_IDS.map((c) => {
                  const label = c === 'none' ? 'None' : CHARS[c].name;
                  const emoji = c === 'embo' ? '🔥' : c === 'jolt' ? '⚡' : c === 'sprig' ? '🌿' : '🚫';
                  return (
                    <button key={c} type="button" aria-pressed={companion === c} onClick={() => pickCompanion(c)} className={`${chip(companion === c)} text-center`}>
                      <span aria-hidden="true" className="block text-lg">{emoji}</span>
                      <span className="block text-[11px] text-slate-300">{label}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex gap-2">
              <GhostButton onClick={() => go('interests')}><ArrowLeft size={14} /> Back</GhostButton>
              <PrimaryButton onClick={enterName}>Continue</PrimaryButton>
            </div>
          </>
        )}

        {step === 'name' && (
          <>
            <Field
              id="welcome-username"
              label="Username"
              icon={<User size={16} />}
              type="text"
              required
              minLength={3}
              maxLength={32}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="quiet_comet42"
              value={username}
              onValueChange={setUsername}
              hint={<p className="text-[11px] text-slate-500">3 to 32 characters: letters, numbers, _ . - · If a name is taken we will tell you at the end.</p>}
            />
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">Need an idea?</span>
                <button
                  type="button"
                  onClick={() => setIdeas(suggestUsernames(interests))}
                  className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 outline-none focus-visible:ring-2 focus-visible:ring-sky-300 rounded"
                >
                  <Shuffle size={12} /> Shuffle
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {ideas.map((n) => (
                  <button key={n} type="button" onClick={() => setUsername(n)} className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-xs text-slate-300 transition-colors hover:border-sky-400/50 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <GhostButton onClick={() => go('style')}><ArrowLeft size={14} /> Back</GhostButton>
              <PrimaryButton onClick={nextFromName}>Continue</PrimaryButton>
            </div>
          </>
        )}

        {step === 'account' && (
          <form onSubmit={createAccount} className="space-y-4">
            <p className="text-xs text-slate-400">
              Creating <strong className="text-slate-200">{username.trim()}</strong>.{' '}
              <button type="button" onClick={() => go('name')} className="text-sky-400 hover:underline">Change</button>
            </p>
            <Field
              id="welcome-email"
              label="Email"
              icon={<Mail size={16} />}
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onValueChange={setEmail}
              hint={<p className="text-[11px] text-slate-500">Only used to identify your account. There is no password reset yet.</p>}
            />
            <Field
              id="welcome-password"
              label="Password"
              icon={<Lock size={16} />}
              type="password"
              required
              minLength={MIN_PASSWORD}
              autoComplete="new-password"
              placeholder="••••••••••••"
              value={password}
              onValueChange={setPassword}
              hint={
                <>
                  <div className="flex gap-1" aria-hidden="true">
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className={`h-1 flex-1 rounded-full transition-all duration-500 ${i <= score ? ['', 'bg-amber-400', 'bg-sky-400', 'bg-indigo-400', 'bg-emerald-400'][score] : 'bg-white/10'}`} />
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    {password.length === 0 ? `At least ${MIN_PASSWORD} characters. A passphrase works well.` : score === 0 ? `${password.length}/${MIN_PASSWORD} characters` : `${['', 'Fair', 'Good', 'Strong', 'Stellar'][score]} · ${password.length} characters`}
                  </p>
                </>
              }
            />
            <SubmitButton loading={loading}>{loading ? 'Creating your account...' : 'Create my account'}</SubmitButton>
            <GhostButton onClick={() => go('name')}><ArrowLeft size={14} /> Back</GhostButton>
          </form>
        )}

        {step === 'done' && (
          <>
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/5 px-3 py-3 text-sm text-emerald-100">
              <Check size={16} className="mr-1.5 inline" aria-hidden="true" />
              Welcome aboard, <strong>{granted?.username ?? username.trim()}</strong>.
            </div>
            {granted ? (
              <>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">Your first mission</div>
                  <div className="mt-0.5 font-medium text-white">{mission.title}</div>
                  <p className="mt-1 text-xs text-slate-400">{mission.why}</p>
                </div>
                <div className="flex gap-2">
                  <PrimaryButton onClick={launch} disabled={warping}>Start with {mission.title}</PrimaryButton>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-300">Your account was created, but we could not sign you in automatically. Sign in with your new details.</p>
                <div className="flex gap-2">
                  <PrimaryButton onClick={skipToSignIn}>Go to sign in</PrimaryButton>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </AuthShell>
  );
};

export default Welcome;
