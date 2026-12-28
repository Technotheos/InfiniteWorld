import { useEffect, useState } from 'react';
import { libraryList, libraryUrl, type LibSong } from '../music/libraryApi';

/** One song from the shared library, opened from its link. Only signed-in players get here. */
export default function Song({ id, onHome }: { id: string; onHome: () => void }) {
  const [state, setState] = useState<{ song: LibSong; url: string } | 'loading' | 'missing' | 'error'>('loading');

  useEffect(() => {
    let live = true;
    (async () => {
      const song = (await libraryList()).find((s) => s.id === id);
      if (!song) return live && setState('missing');
      const { url } = await libraryUrl(id);
      if (live) setState({ song, url });
    })().catch(() => live && setState('error'));
    return () => {
      live = false;
    };
  }, [id]);

  return (
    <main className="min-h-screen grid place-items-center bg-[#06050b] px-6 text-center text-[#eee9dc]">
      <div className="w-full max-w-md space-y-5">
        {state === 'loading' && <p role="status">Loading the song…</p>}
        {state === 'missing' && <p>This song is no longer in the library.</p>}
        {state === 'error' && <p role="alert">The song didn’t load. Check your connection and reload.</p>}
        {typeof state === 'object' && (
          <>
            <h1 className="text-3xl font-light">{state.song.title}</h1>
            {state.song.artist && <p className="text-[#a49fb0]">{state.song.artist}</p>}
            <audio controls src={state.url} className="w-full" aria-label={state.song.title} />
          </>
        )}
        <button type="button" className="rounded-full border border-white/20 px-5 py-2" onClick={onHome}>
          Go to Home
        </button>
      </div>
    </main>
  );
}
