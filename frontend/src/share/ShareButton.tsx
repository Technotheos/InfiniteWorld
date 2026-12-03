import { useEffect, useRef, useState } from 'react';
import { Check, Share2 } from 'lucide-react';

interface Props {
  /** An in-app path such as "/u/alice". The origin is added here, so only same-site links can be shared. */
  path?: string;
  /** For private rooms: make a single-use invite and return its path (e.g. "/invite/<token>"). */
  makePath?: () => Promise<string>;
  /** What the share sheet shows. For anything private keep these neutral: they are visible to whoever receives the link. */
  title: string;
  text: string;
  label?: string;
  className?: string;
}

type Phase = 'idle' | 'working' | 'copied' | 'ready' | 'error';

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/**
 * Shares a link with the Web Share API and falls back to copying it.
 *
 * Browsers only allow the share sheet right after a tap. A private room needs a network call first
 * (to mint the invite), which on some browsers (Safari) uses up that allowance. When the sheet is
 * refused we keep the link and turn the button into "Share link": one more tap and it opens.
 */
export function ShareButton({ path, makePath, title, text, label = 'Share', className }: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [msg, setMsg] = useState('');
  const ready = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const settle = (p: Phase, m = '') => {
    setPhase(p);
    setMsg(m);
    window.clearTimeout(timer.current);
    if (p === 'copied' || p === 'error') timer.current = window.setTimeout(() => setPhase('idle'), 2500);
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      settle('copied', 'Link copied');
    } catch {
      settle('error', 'Could not copy the link');
    }
  };

  const open = async (url: string): Promise<boolean> => {
    const data = { title, text, url };
    if (typeof navigator.share !== 'function' || (navigator.canShare && !navigator.canShare(data))) {
      await copy(url);
      return true;
    }
    try {
      await navigator.share(data);
      settle('idle');
      return true;
    } catch (e) {
      if (isAbort(e)) {
        settle('idle'); // the person closed the sheet
        return true;
      }
      return false; // refused (no recent tap) or unsupported
    }
  };

  const click = async () => {
    if (phase === 'working') return;
    if (ready.current) {
      const url = ready.current;
      ready.current = null;
      if (!(await open(url))) await copy(url);
      return;
    }
    setPhase('working');
    try {
      const p = makePath ? await makePath() : path;
      if (!p || !p.startsWith('/') || p.startsWith('//')) throw new Error('No link to share.');
      const url = `${location.origin}${p}`;
      if (!(await open(url))) {
        ready.current = url;
        settle('ready', 'Link ready');
      }
    } catch (e) {
      settle('error', e instanceof Error ? e.message : 'Could not make a link');
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => void click()}
        disabled={phase === 'working'}
        className={className ?? 'inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-[#eee9dc] transition hover:bg-white/10 disabled:opacity-60'}
      >
        {phase === 'copied' ? <Check size={15} /> : <Share2 size={15} />}
        {phase === 'ready' ? 'Share link' : label}
      </button>
      <span role="status" aria-live="polite" className="text-xs text-[#a49fb0]">
        {phase === 'copied' || phase === 'error' || phase === 'ready' ? msg : ''}
      </span>
    </span>
  );
}
