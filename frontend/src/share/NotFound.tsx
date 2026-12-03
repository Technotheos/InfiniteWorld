import { Logo } from '../components/Logo';

/** Shown for an unknown path, a malformed code, or a page that does not exist. It says nothing about why. */
export function NotFound({ onHome }: { onHome: () => void }) {
  return (
    <div className="grid min-h-screen place-items-center bg-[#06050b] px-5 text-[#eee9dc]">
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#0d0b16] p-8 text-center shadow-2xl">
        <div className="mb-5 flex justify-center">
          <Logo size={52} />
        </div>
        <h1 className="text-xl font-semibold">Nothing here</h1>
        <p className="mt-2 text-sm text-[#a49fb0]">This page doesn't exist, or the link is wrong.</p>
        <button
          type="button"
          onClick={onHome}
          className="mt-6 rounded-xl bg-[#e9b872] px-5 py-2.5 text-sm font-semibold text-[#1a1208] hover:brightness-110"
        >
          Go home
        </button>
      </div>
    </div>
  );
}
