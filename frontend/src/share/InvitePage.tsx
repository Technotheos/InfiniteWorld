import { useEffect, useState } from 'react';
import { Logo } from '../components/Logo';
import { paths } from '../router';
import { redeemInvite } from './invitesApi';

interface Props {
  token: string;
  /** Called with the in-app path to continue to (the room the invite was for). */
  onJoin: (path: string) => void;
  onHome: () => void;
}

/**
 * /invite/:token. Spends the token on the server, which checks it again (unused, unexpired, and that this
 * account may enter), then moves on to the room. The page never shows the room's name, map or host: a link
 * that fails must not tell a stranger anything.
 */
export function InvitePage({ token, onJoin, onHome }: Props) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    redeemInvite(token)
      .then((r) => {
        if (live) onJoin(r.kind === 'studio' ? paths.studio(r.code) : paths.game(r.code));
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : 'This invitation is not valid.');
      });
    return () => {
      live = false;
    };
    // onJoin is a fresh closure each render; the token is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="grid min-h-screen place-items-center bg-[#06050b] px-5 text-[#eee9dc]">
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#0d0b16] p-8 text-center shadow-2xl">
        <div className="mb-5 flex justify-center">
          <Logo size={52} animated={!error} />
        </div>
        {error ? (
          <>
            <h1 className="text-xl font-semibold">This invitation can't be used</h1>
            <p className="mt-2 text-sm text-[#a49fb0]">{error}</p>
            <p className="mt-1 text-sm text-[#a49fb0]">Invitations work once and expire quickly. Ask for a new one.</p>
            <button
              type="button"
              onClick={onHome}
              className="mt-6 rounded-xl bg-[#e9b872] px-5 py-2.5 text-sm font-semibold text-[#1a1208] hover:brightness-110"
            >
              Go home
            </button>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold">Opening your invitation…</h1>
            <p className="mt-2 text-sm text-[#a49fb0]" aria-live="polite">One moment.</p>
          </>
        )}
      </div>
    </div>
  );
}
