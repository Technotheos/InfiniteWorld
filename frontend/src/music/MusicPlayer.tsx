import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown, Globe, Loader2, Music, Pause, Play, Plus, Repeat, Repeat1, Share2, Shuffle, SkipBack, SkipForward, Trash2, Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { FOCUS } from '../game/chain-lab/ui';
import {
  addFiles, addFromLibrary, cycleRepeat, deleteShared, dismissMicNotice, isBad, next, playIndex, prev, refreshLibrary, removeTrack,
  resetLibrary, seek, setAutoShare, setVolume, shareAll, shareTrack, toggle, toggleMute, toggleShuffle, useMusic, type Track,
} from './musicStore';
import { useMusicSlot } from './musicSlot';
import { coverUrl } from './libraryApi';
import { subscribe as onSession, getSession } from '../session';
import './music.css';
 
/**
 * The music player, in two parts that share one store (musicStore.ts):
 *
 *   Badge  a small round control that lives on the profile picture's ring (Home) and grows out of the picture the
 *          moment music is added. It shows the song's cover (or the gold-violet disc), and while music plays a neon-blue
 *          dot circles it in step with the profile ring's own dot. Pages without a profile ring get it in the top-left.
 *   Card   click the badge and a card opens right under it (a bottom sheet on phones): seek, transport, volume,
 *          playlist, drop zone.
 *
 * It is mounted once in App, so the music keeps playing across pages.
 */
 
const GLASS = 'bg-[#0d0b16]/80 backdrop-blur-xl border border-white/10 shadow-2xl shadow-black/40';
const ICON_BTN = `grid place-items-center rounded-full text-[#a49fb0] transition-colors hover:text-[#eee9dc] ${FOCUS}`;
const ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.weba';
const BLUE = '#3ea6ff';
const CARD_W = 320;
 
const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return '–:––';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
 
function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 640px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 640px)');
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}
 
/** Where the card should open: just under the profile ring (kept up to date while open), or a default corner. */
function useAnchor(slot: HTMLElement | null, active: boolean) {
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 68, top: 76 });
  const measure = useCallback(() => {
    const maxLeft = Math.max(8, window.innerWidth - CARD_W - 16);
    if (!slot) return setPos({ left: Math.min(68, maxLeft), top: 76 });
    const r = slot.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(r.left - 8, maxLeft)), top: Math.max(8, r.bottom + 14) });
  }, [slot]);
  useLayoutEffect(() => {
    if (!active) return;
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true); // Home scrolls inside <main>
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [active, measure]);
  return pos;
}
 
export function MusicPlayer() {
  const m = useMusic();
  const slot = useMusicSlot();
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const anchor = useAnchor(slot, open && wide);
  // 'all' or a track id while the "everybody will hear this" question is showing.
  const [confirm, setConfirm] = useState<string | null>(null);

  // The shared list follows the login: fetched when someone signs in, dropped when they sign out.
  useEffect(() => {
    let last = getSession()?.username ?? null;
    if (last) void refreshLibrary();
    return onSession((s) => {
      const now = s?.username ?? null;
      if (now === last) return;
      last = now;
      if (now) void refreshLibrary();
      else resetLibrary();
    });
  }, []);
  useEffect(() => {
    if (open && getSession()) void refreshLibrary(); // pick up songs added since you last looked
  }, [open]);
 
  const has = m.tracks.length > 0;
  const track: Track | undefined = m.tracks[m.index];
 
  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) document.querySelector<HTMLElement>('[data-music-badge] button')?.focus();
  }, []);
 
  // Open: move focus into the card so Space and the arrows work at once. Escape or a click elsewhere closes it.
  useEffect(() => {
    if (!open) return;
    cardRef.current?.focus({ preventScroll: true });
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest('[data-music-card], [data-music-badge]')) return;
      close(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open, close]);
 
  const pick = () => fileRef.current?.click();
  const onPicked = () => {
    const f = fileRef.current?.files;
    if (f && f.length) addFiles(f);
    if (fileRef.current) fileRef.current.value = ''; // so the same file can be chosen again
  };
  const onDrag = (e: DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    setDragging(true);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  };
  const dropProps = {
    onDragOver: onDrag,
    onDragEnter: onDrag,
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop,
  };
 
  // Space plays/pauses, arrows seek and change volume. Only while the card itself has focus, never inside a
  // button or slider (they already do the right thing with those keys).
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === ' ') toggle();
    else if (e.key === 'ArrowRight') seek(m.time + 5);
    else if (e.key === 'ArrowLeft') seek(m.time - 5);
    else if (e.key === 'ArrowUp') setVolume(m.volume + 0.05);
    else if (e.key === 'ArrowDown') setVolume(m.volume - 0.05);
    else return;
    e.preventDefault();
  };
 
  const badge = <Badge open={open} onToggle={() => setOpen((o) => !o)} slot={slot} dropProps={dropProps} dragging={dragging} showNotices={!open} />;
 
  const pct = m.duration > 0 ? Math.min(100, (m.time / m.duration) * 100) : 0;
  const cardPos: CSSProperties = wide ? { left: anchor.left, top: anchor.top, width: CARD_W } : { paddingBottom: 'env(safe-area-inset-bottom, 0px)' };
 
  return (
    <>
      <input ref={fileRef} type="file" accept={ACCEPT} multiple className="hidden" onChange={onPicked} tabIndex={-1} aria-hidden="true" />
      {/* Announces the title when it changes, for screen readers. */}
      <div className="sr-only" role="status" aria-live="polite">
        {track ? `Now playing: ${track.title}${track.artist ? ` by ${track.artist}` : ''}` : ''}
      </div>
 
      {slot ? createPortal(badge, slot) : <div className="fixed left-[68px] top-[22px] z-[45]">{badge}</div>}
 
      {open && (
        <div
          ref={cardRef}
          data-music-card
          role="dialog"
          aria-label="Music player"
          tabIndex={-1}
          onKeyDown={onKeyDown}
          {...dropProps}
          style={cardPos}
          className={`mp-pop fixed z-[60] overflow-hidden text-[#eee9dc] ${GLASS} ${FOCUS} ${
            wide ? 'rounded-2xl' : 'inset-x-0 bottom-0 w-full rounded-t-2xl'
          } ${dragging ? '!border-[#e9b872]/70 ring-1 ring-[#e9b872]/40' : ''}`}
        >
          {/* the song's cover, blurred, as a faint glow behind everything */}
          {track?.cover && <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-25 blur-2xl" style={{ backgroundImage: `url(${track.cover})`, backgroundSize: 'cover', backgroundPosition: 'center' }} />}
 
          <div className="relative p-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#9b8cff]">Now playing</span>
              <button type="button" aria-label="Collapse music player" onClick={() => close()} className={`${ICON_BTN} h-8 w-8`}>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </div>
 
            <Notices error={m.error} mic={m.micNotice} inline />
 
            {has && track ? (
              <div className="mt-3 flex items-center gap-3">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#06050b]">
                  {track.cover ? <img src={track.cover} alt="" className="mp-cover" draggable={false} /> : <div className="grid h-full w-full place-items-center"><Disc playing={m.playing} size={40} /></div>}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm text-[#eee9dc]" title={track.title}>{track.title}</div>
                  <div className="truncate font-mono text-[10px] uppercase tracking-[0.16em] text-[#a49fb0]">{track.artist || (track.remote ? `shared by ${track.owner}` : 'on this device')}</div>
                </div>
              </div>
            ) : null}
 
            {/* seek */}
            <div className="mt-4">
              <input
                type="range"
                className="mp-range"
                aria-label="Seek"
                aria-valuetext={`${fmt(m.time)} of ${fmt(m.duration)}`}
                min={0}
                max={m.duration > 0 ? m.duration : 1}
                step={0.1}
                value={Math.min(m.time, m.duration || 1)}
                disabled={!has}
                onChange={(e) => seek(Number(e.target.value))}
                style={{ '--mp-fill': `${pct}%` } as CSSProperties}
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-[#a49fb0]">
                <span>{fmt(m.time)}</span>
                <span>{fmt(m.duration)}</span>
              </div>
            </div>
 
            {/* transport */}
            <div className="mt-2 flex items-center justify-between px-1">
              <button type="button" aria-label="Shuffle" aria-pressed={m.shuffle} onClick={toggleShuffle} className={`${ICON_BTN} h-9 w-9 ${m.shuffle ? '!text-[#e9b872]' : ''}`}>
                <Shuffle size={16} aria-hidden="true" />
              </button>
              <button type="button" aria-label="Previous track" onClick={prev} disabled={!has} className={`${ICON_BTN} h-9 w-9 disabled:opacity-40`}>
                <SkipBack size={18} aria-hidden="true" />
              </button>
              <PlayButton playing={m.playing} size={44} disabled={!has} onClick={toggle} />
              <button type="button" aria-label="Next track" onClick={next} disabled={!has} className={`${ICON_BTN} h-9 w-9 disabled:opacity-40`}>
                <SkipForward size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={m.repeat === 'one' ? 'Repeat: this track' : m.repeat === 'all' ? 'Repeat: all' : 'Repeat: off'}
                aria-pressed={m.repeat !== 'off'}
                onClick={cycleRepeat}
                className={`${ICON_BTN} h-9 w-9 ${m.repeat !== 'off' ? '!text-[#e9b872]' : ''}`}
              >
                {m.repeat === 'one' ? <Repeat1 size={16} aria-hidden="true" /> : <Repeat size={16} aria-hidden="true" />}
              </button>
            </div>
 
            {/* volume */}
            <div className="mt-2 flex items-center gap-2">
              <button type="button" aria-label={m.muted ? 'Unmute' : 'Mute'} aria-pressed={m.muted} onClick={toggleMute} className={`${ICON_BTN} h-8 w-8 shrink-0 ${m.muted ? '' : '!text-[#e9b872]'}`}>
                {m.muted || m.volume === 0 ? <VolumeX size={16} aria-hidden="true" /> : m.volume < 0.45 ? <Volume1 size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
              </button>
              <input
                type="range"
                className="mp-range"
                aria-label="Volume"
                aria-valuetext={`${Math.round((m.muted ? 0 : m.volume) * 100)} percent`}
                min={0}
                max={1}
                step={0.01}
                value={m.muted ? 0 : m.volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                // The fill follows what you actually hear, so a duck is a visible dip (and turns violet).
                style={{ '--mp-fill': `${Math.round(m.shownVolume * 100)}%`, '--mp-color': m.ducking ? '#9b8cff' : '#e9b872' } as CSSProperties}
              />
              <span className="w-[4.2rem] shrink-0 text-right font-mono text-[10px] uppercase tracking-[0.16em] text-[#9b8cff]" aria-live="polite">
                {m.ducking ? <span className="mp-fade">Ducking</span> : ''}
              </span>
            </div>
 
            {/* playlist */}
            {has ? (
              <ul className="mp-scroll mt-3 max-h-[200px] overflow-y-auto" aria-label="Playlist">
                {m.tracks.map((t, i) => {
                  const current = i === m.index;
                  return (
                    <li key={t.id} className={`group flex items-center gap-1 rounded-lg ${current ? 'bg-[#e9b872]/10' : 'hover:bg-white/5'}`}>
                      <button
                        type="button"
                        aria-label={`Play ${t.title}`}
                        aria-current={current ? 'true' : undefined}
                        onClick={() => playIndex(i)}
                        className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left ${FOCUS}`}
                      >
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${current ? 'bg-[#e9b872]' : 'bg-transparent'}`} aria-hidden="true" />
                        <span className={`min-w-0 flex-1 truncate text-[12px] ${isBad(t.id) ? 'text-[#a49fb0] line-through' : current ? 'text-[#eee9dc]' : 'text-[#cfc9bb]'}`}>{t.title}</span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#a49fb0]">{t.duration ? fmt(t.duration) : '–:––'}</span>
                      </button>
                      {t.sharing ? (
                        <span className="grid h-7 w-7 shrink-0 place-items-center text-[#9b8cff]" role="status" aria-label={`Sharing ${t.title}`}><Loader2 size={13} className="animate-spin" aria-hidden="true" /></span>
                      ) : t.remote ? (
                        <span className="grid h-7 w-5 shrink-0 place-items-center text-[#3ea6ff]" title={t.mine ? 'Shared by you' : `Shared by ${t.owner}`}><Globe size={12} aria-label={t.mine ? 'Shared by you' : `Shared by ${t.owner}`} /></span>
                      ) : t.file ? (
                        <button type="button" aria-label={`Share ${t.title} with everyone`} title="Share with everyone" onClick={() => setConfirm(t.id)} className={`${ICON_BTN} h-7 w-7 shrink-0 hover:!text-[#3ea6ff]`}>
                          <Share2 size={13} aria-hidden="true" />
                        </button>
                      ) : null}
                      {t.remote && t.mine && (
                        <button type="button" aria-label={`Remove ${t.title} from the shared library`} title="Remove from the shared library for everyone" onClick={() => void deleteShared(t.remote!)} className={`${ICON_BTN} h-7 w-7 shrink-0 hover:!text-[#ff5d4a]`}>
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      )}
                      <button type="button" aria-label={`Remove ${t.title} from my playlist`} title="Remove from my playlist" onClick={() => removeTrack(t.id)} className={`${ICON_BTN} h-7 w-7 shrink-0 hover:!text-[#ff5d4a]`}>
                        <X size={13} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 rounded-xl px-2 py-4 text-center text-[12px] text-[#a49fb0]">Drop audio files here</p>
            )}
 
            {confirm && (
              <div role="alertdialog" aria-label="Share with everyone" className="mt-2 rounded-xl border border-[#3ea6ff]/40 bg-[#3ea6ff]/5 p-2.5 text-[11px] text-[#cfc9bb]">
                <p>{confirm === 'all' ? 'These songs' : 'This song'} will be uploaded to the server and everybody signed in can listen. Only share music you have the right to share.</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" autoFocus onClick={() => { const c = confirm; setConfirm(null); void (c === 'all' ? shareAll() : shareTrack(c)); }} className={`rounded-lg bg-[#3ea6ff] px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[#06050b] ${FOCUS}`}>I can share it</button>
                  <button type="button" onClick={() => setConfirm(null)} className={`rounded-lg border border-white/20 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-[#a49fb0] ${FOCUS}`}>Cancel</button>
                </div>
              </div>
            )}
            {!confirm && m.tracks.some((t) => t.file && !t.remote && !t.sharing) && (
              <button type="button" onClick={() => setConfirm('all')} className={`mt-2 flex w-full items-center justify-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[#a49fb0] hover:text-[#3ea6ff] ${FOCUS}`}>
                <Share2 size={12} aria-hidden="true" /> Share my songs with everyone
              </button>
            )}

            {/* songs other people (or you, earlier) shared, not yet in my playlist: I choose which to use */}
            {(() => {
              const inList = new Set(m.tracks.map((t) => t.remote));
              const more = m.library.filter((x) => !inList.has(x.id));
              if (m.libraryState === 'failed') return <p className="mt-3 text-center text-[11px] text-[#a49fb0]">Couldn't load shared songs. <button type="button" className={`underline ${FOCUS}`} onClick={() => void refreshLibrary()}>Try again</button></p>;
              if (more.length === 0) return null;
              return (
                <div className="mt-3">
                  <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#3ea6ff]">Shared songs · {more.length}</div>
                  <ul className="mp-scroll mt-1 max-h-[140px] overflow-y-auto" aria-label="Shared songs">
                    {more.map((x) => (
                      <li key={x.id} className="flex items-center gap-1 rounded-lg hover:bg-white/5">
                        {x.cover && <img src={coverUrl(x)} alt="" loading="lazy" className="ml-1 h-8 w-8 shrink-0 rounded object-cover" />}
                        <div className="min-w-0 flex-1 px-2 py-1.5">
                          <div className="truncate text-[12px] text-[#cfc9bb]" title={x.title}>{x.title}</div>
                          <div className="truncate font-mono text-[9px] uppercase tracking-[0.14em] text-[#a49fb0]">{x.artist ? `${x.artist} · ` : ''}by {x.owner}</div>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#a49fb0]">{x.dur_ms ? fmt(x.dur_ms / 1000) : ''}</span>
                        <button type="button" aria-label={`Add ${x.title} to my playlist`} title="Add to my playlist" onClick={() => addFromLibrary(x.id)} className={`${ICON_BTN} h-7 w-7 shrink-0 hover:!text-[#e9b872]`}>
                          <Plus size={14} aria-hidden="true" />
                        </button>
                        {x.mine && (
                          <button type="button" aria-label={`Remove ${x.title} from the shared library`} title="Remove from the shared library for everyone" onClick={() => void deleteShared(x.id)} className={`${ICON_BTN} h-7 w-7 shrink-0 hover:!text-[#ff5d4a]`}>
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()}

            <label className="mt-2 flex cursor-pointer items-start gap-2 text-[11px] text-[#a49fb0]">
              <input type="checkbox" checked={m.autoShare} onChange={(e) => setAutoShare(e.target.checked)} className="mt-0.5 accent-[#3ea6ff]" />
              <span>Keep songs I add on the server and share them with everyone signed in (so they are here on every device). Only add music you may share.</span>
            </label>
            <button
              type="button"
              onClick={pick}
              className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed py-2.5 font-mono text-[10px] uppercase tracking-[0.18em] transition-colors ${
                dragging ? 'border-[#e9b872] text-[#e9b872]' : 'border-white/20 text-[#a49fb0] hover:border-[#e9b872]/60 hover:text-[#e9b872]'
              } ${FOCUS}`}
            >
              <Plus size={13} aria-hidden="true" />
              {dragging ? 'Drop to add' : 'Add files'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
 
/* ------------------------------------------------------------------ the badge */
 
function Badge({
  open, onToggle, slot, dropProps, dragging, showNotices,
}: {
  open: boolean;
  onToggle: () => void;
  slot: HTMLElement | null;
  dropProps: Record<string, unknown>;
  dragging: boolean;
  showNotices: boolean;
}) {
  const m = useMusic();
  const orbit = useRef<SVGSVGElement>(null);
  const has = m.tracks.length > 0;
  const track = m.tracks[m.index];
  const size = has ? 38 : 32;
 
  // Distance from the badge back to the middle of the profile ring: where it grows out from.
  const fx = slot ? slot.offsetWidth / 2 - (size / 2 - 8) : 30;
  const fy = slot ? size / 2 - 8 - slot.offsetHeight / 2 : -30;
 
  // Put the blue dot at exactly the same point of the 40s loop as the profile ring's gold dot.
  useEffect(() => {
    if (!m.playing) return;
    const id = requestAnimationFrame(() => {
      const mine = orbit.current?.getAnimations?.()[0];
      const theirs = document.querySelector('[data-sigil-spin]')?.getAnimations?.()[0];
      if (mine && theirs && theirs.currentTime != null) mine.currentTime = theirs.currentTime;
    });
    return () => cancelAnimationFrame(id);
  }, [m.playing, has, slot]);
 
  return (
    <div
      key={has ? 'on' : 'off'} // a new first song replays the grow-out
      data-music-badge
      {...dropProps}
      className={`mp-root pointer-events-auto flex items-end ${slot ? 'absolute -bottom-2 -left-2' : 'relative'} ${has ? 'mp-emerge' : 'mp-in'}`}
      style={{ '--mp-fx': `${fx}px`, '--mp-fy': `${fy}px` } as CSSProperties}
    >
      <div className="group relative" style={{ width: size, height: size }}>
        {/* neon-blue dot, only while music plays */}
        {has && (
          <svg
            ref={orbit}
            viewBox="0 0 100 100"
            aria-hidden="true"
            className="mp-orbit pointer-events-none absolute -inset-[7px] h-[calc(100%+14px)] w-[calc(100%+14px)] transition-opacity duration-500"
            style={{ opacity: m.playing ? 1 : 0 }}
          >
            <circle cx="50" cy="50" r="46" fill="none" stroke={BLUE} strokeOpacity="0.28" strokeWidth="1.2" strokeDasharray="2 5" />
            <circle cx="50" cy="4" r="5.5" fill={BLUE} className="mp-blue" />
          </svg>
        )}
 
        <button
          type="button"
          aria-label={has ? `Music player. Now playing ${track?.title ?? ''}` : 'Add music'}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={onToggle}
          style={{ boxShadow: '0 4px 14px rgba(0,0,0,0.55)' }}
          className={`relative grid h-full w-full place-items-center overflow-hidden rounded-full border bg-[#0d0b16] transition-[border-color,color] duration-300 ${FOCUS} ${
            dragging ? 'border-[#e9b872]' : has ? 'border-white/15' : 'border-white/15 text-[#3ea6ff] hover:border-white/30 hover:text-[#8fd0ff]'
          }`}
        >
          {has && track ? <Disc playing={m.playing} size={size} cover={track.cover} /> : <Music size={15} aria-hidden="true" style={{ filter: 'drop-shadow(0 0 4px #3ea6ff)' }} />}
        </button>
 
        {!open && (
          <span className="pointer-events-none absolute left-0 top-full z-10 mt-2 max-w-[14rem] truncate whitespace-nowrap rounded-md border border-white/10 bg-[#0d0b16] px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-[#eee9dc] opacity-0 transition-opacity group-hover:opacity-100">
            {has && track ? `${track.title}${track.artist ? ` · ${track.artist}` : ''}` : 'Add music'}
          </span>
        )}
      </div>
 
      {has && <div className="-ml-2 mb-0 self-end"><PlayButton playing={m.playing} size={22} onClick={toggle} /></div>}
 
      {showNotices && (m.error || m.micNotice) && (
        <div className="absolute left-0 top-full mt-2">
          <Notices error={m.error} mic={m.micNotice} />
        </div>
      )}
    </div>
  );
}
 
/* ------------------------------------------------------------------ pieces */
 
function Disc({ playing, size, cover }: { playing: boolean; size: number; cover?: string }) {
  return (
    <span className="mp-disc relative block shrink-0 overflow-hidden rounded-full" data-playing={playing} style={{ width: size, height: size }} aria-hidden="true">
      {cover ? <img src={cover} alt="" className="mp-cover" draggable={false} /> : null}
    </span>
  );
}
 
function PlayButton({ playing, size, onClick, disabled }: { playing: boolean; size: number; onClick: () => void; disabled?: boolean }) {
  const icon = size > 36 ? 20 : size > 26 ? 15 : 11;
  return (
    <button
      type="button"
      aria-label={playing ? 'Pause' : 'Play'}
      onClick={onClick}
      disabled={disabled}
      style={{ width: size, height: size }}
      className={`grid shrink-0 place-items-center rounded-full bg-[#e9b872] text-[#06050b] shadow-md shadow-black/40 transition hover:brightness-110 active:scale-95 disabled:opacity-40 ${FOCUS}`}
    >
      {playing ? <Pause size={icon} fill="currentColor" aria-hidden="true" /> : <Play size={icon} fill="currentColor" className="ml-px" aria-hidden="true" />}
    </button>
  );
}
 
function Notices({ error, mic, inline }: { error: string | null; mic: boolean; inline?: boolean }) {
  if (!error && !mic) return null;
  return (
    <div className={`${inline ? 'mt-2' : 'pointer-events-none'} flex w-max max-w-[min(18rem,calc(100vw-2rem))] flex-col items-start gap-1.5`}>
      {mic && (
        <div role="status" className="mp-fade pointer-events-auto flex items-center gap-2 rounded-lg border border-[#e9b872]/40 bg-[#0d0b16]/95 px-2.5 py-1.5 text-[11px] text-[#e9b872]">
          <span>Mic is on: music may be heard by others.</span>
          <button type="button" aria-label="Dismiss notice" onClick={dismissMicNotice} className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[#e9b872]/70 hover:text-[#e9b872] ${FOCUS}`}>
            <X size={11} aria-hidden="true" />
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="mp-fade rounded-lg border border-[#ff5d4a]/40 bg-[#0d0b16]/95 px-2.5 py-1.5 text-[11px] text-[#ff5d4a]">
          {error}
        </div>
      )}
    </div>
  );
}
 