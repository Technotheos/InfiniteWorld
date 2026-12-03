import { ArrowLeft } from 'lucide-react';
import { ProfileCard } from '../social/ProfileCard';
import { ShareButton } from '../share/ShareButton';
import { paths } from '../router';

/**
 * /u/:username for someone else's profile. The card does the work (the server decides what you may see);
 * this page gives it an address, a Back button and a Share button.
 */
export default function PublicProfile({ name, onBack }: { name: string; onBack: () => void }) {
  return (
    <div className="min-h-screen bg-[#06050b] text-[#eee9dc]">
      <header className="fixed inset-x-0 top-0 z-[90] flex items-center justify-between gap-3 p-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-sm text-[#c9c4d2] backdrop-blur-md transition hover:bg-white/10 hover:text-[#eee9dc]"
        >
          <ArrowLeft size={16} /> Back
        </button>
        <ShareButton
          path={paths.profile(name)}
          title={`${name} on Infinite World`}
          text={`Meet ${name} on Infinite World.`}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-sm text-[#c9c4d2] backdrop-blur-md transition hover:bg-white/10 hover:text-[#eee9dc]"
        />
      </header>
      <ProfileCard name={name} onClose={onBack} />
    </div>
  );
}
