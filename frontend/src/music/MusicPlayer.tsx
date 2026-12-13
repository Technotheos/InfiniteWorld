import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import {
  ChevronDown, Music, Pause, Play, Plus, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { useRouter } from '../router';
import { FOCUS } from '../game/chain-lab/ui';
import {
  addFiles, cycleRepeat, dismissMicNotice, isBad, next, playIndex, prev, removeTrack, seek, setVolume, toggle, toggleMute,
  toggleShuffle, useMusic, type Track,
} from './musicStore';
import './music.css';

/**
 * The now-playing capsule: one quiet control, same corner on every page, three states:
 *   idle      a 40px glass button (nothing loaded)
 *   compact   a 260px pill: disc, title, play/pause, next, progress line
 *   expanded  a 320px card: seek, transport, volume, playlist, drop zone (a bottom sheet on phones)
 * It is mounted once in App, so the music keeps playing across pages.
 */

const GLASS = 'bg-[#0d0b16]/75 backdrop-blur-xl border border-white/10 shadow-2xl shadow-black/40';
const ICON_BTN = `grid place-items-center rounded-full text-[#a49fb0] transition-colors hover:text-[#eee9dc] ${FOCUS}`;
const ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.weba';

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return '–:––';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

export function MusicPlayer() {
  const m = useMusic();
  const { route } = useRouter();
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const has = m.tracks.length > 0;
  const track: Track | undefined = m.tracks[m.index];
  // In the Chain Lab the transport controls sit near this corner: while a replay may be running, shrink to the disc.
  const discOnly = route.name === 'lab-chain' && has && !open;
  const mode: 'idle' | 'disc' | 'compact' | 'expanded' = open ? 'expanded' : !has ? 'idle' : discOnly ? 'disc' : 'compact';

  // Escape folds the card back down.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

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

  // Space plays/pauses, arrows seek and change volume. Only when focus is on the capsule itself, never inside a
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

  const pos =
    mode === 'expanded'
      ? 'inset-x-0 bottom-0 sm:inset-x-auto sm:left-4 sm:bottom-16'
      : mode === 'compact'
        ? 'left-4 right-4 bottom-16 sm:right-auto'
        : 'left-4 bottom-16';
  const size =
    mode === 'expanded'
      ? 'w-full sm:w-[320px] rounded-t-2xl sm:rounded-2xl'
      : mode === 'compact'
        ? 'h-12 w-auto sm:w-[260px] rounded-full'
        : 'h-10 w-10 rounded-full';

  const pct = m.duration > 0 ? Math.min(100, (m.time / m.duration) * 100) : 0;

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label="Music player"
      tabIndex={mode === 'idle' ? -1 : 0}
      onKeyDown={onKeyDown}
      onDragOver={onDrag}
      onDragEnter={onDrag}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
      style={mode === 'expanded' ? { paddingBottom: 'env(safe-area-inset-bottom, 0px)' } : undefined}
      className={`mp-root mp-in fixed z-[45] overflow-visible text-[#eee9dc] transition-[width,border-radius] duration-200 ease-out ${GLASS} ${pos} ${size} ${FOCUS} ${
        dragging ? '!border-[#e9b872]/70 ring-1 ring-[#e9b872]/40' : ''
      }`}
    >
      <input ref={fileRef} type="file" accept={ACCEPT} multiple className="hidden" onChange={onPicked} tabIndex={-1} aria-hidden="true" />

      {/* Announces the title when it changes, for screen readers. */}
      <div className="sr-only" role="status" aria-live="polite">
        {track ? `Now playing: ${track.title}` : ''}
      </div>

      {/* Short messages float just above the capsule. */}
      <Notices error={m.error} mic={m.micNotice} />

      {mode === 'idle' && (
        <button
          type="button"
          aria-label="Add music"
          onClick={() => setOpen(true)}
          className={`group relative h-full w-full rounded-full text-[#a49fb0] hover:text-[#e9b872] ${ICON_BTN}`}
        >
          <Music size={16} aria-hidden="true" />
          <span className="pointer-events-none absolute bottom-full left-0 mb-2 whitespace-nowrap rounded-md border border-white/10 bg-[#0d0b16] px-2 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-[#eee9dc] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            Add music
          </span>
        </button>
      )}

      {mode === 'disc' && (
        <button type="button" aria-label={`Open music player. Now playing ${track?.title ?? ''}`} onClick={() => setOpen(true)} className={`grid h-full w-full place-items-center rounded-full ${FOCUS}`}>
          <Disc playing={m.playing} size={26} />
        </button>
      )}

      {mode === 'compact' && track && (
        <div className="relative flex h-full items-center gap-2.5 overflow-hidden rounded-full pl-2 pr-2">
          <button type="button" aria-label="Open music player" aria-expanded={false} onClick={() => setOpen(true)} className={`shrink-0 rounded-full ${FOCUS}`}>
            <Disc playing={m.playing} size={32} />
          </button>
          <button type="button" aria-label={`Open music player. Now playing ${track.title}`} onClick={() => setOpen(true)} className={`mp-title-wrap min-w-0 flex-1 overflow-hidden rounded text-left ${FOCUS}`} onMouseEnter={measureMarquee} onFocus={measureMarquee}>
            <span className="mp-title text-[12px] leading-4 text-[#eee9dc]">{track.title}</span>
            <span className="block font-mono text-[10px] uppercase leading-3 tracking-[0.16em] text-[#a49fb0]">local file</span>
          </button>
          <PlayButton playing={m.playing} size={32} onClick={toggle} />
          <button type="button" aria-label="Next track" onClick={next} className={`${ICON_BTN} h-8 w-8 shrink-0`}>
            <SkipForward size={15} aria-hidden="true" />
          </button>
          {/* 2px progress line along the bottom edge */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/10" aria-hidden="true">
            <div className="h-full bg-[#e9b872]" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {mode === 'expanded' && (
        <div className="mp-in p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#9b8cff]">Now playing</span>
            <button type="button" aria-label="Collapse music player" aria-expanded onClick={() => setOpen(false)} className={`${ICON_BTN} h-8 w-8`}>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          </div>

          {has && track ? (
            <div className="mt-3 flex items-center gap-3">
              <Disc playing={m.playing} size={44} />
              <div className="min-w-0">
                <div className="truncate text-sm text-[#eee9dc]" title={track.title}>{track.title}</div>
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#a49fb0]">local file</div>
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
                    <button type="button" aria-label={`Remove ${t.title}`} onClick={() => removeTrack(t.id)} className={`${ICON_BTN} h-7 w-7 shrink-0 hover:!text-[#ff5d4a]`}>
                      <X size={13} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-3 rounded-xl px-2 py-4 text-center text-[12px] text-[#a49fb0]">Drop audio files here</p>
          )}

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
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ pieces */

function Disc({ playing, size }: { playing: boolean; size: number }) {
  return <span className="mp-disc relative block shrink-0 rounded-full" data-playing={playing} style={{ width: size, height: size }} aria-hidden="true" />;
}

function PlayButton({ playing, size, onClick, disabled }: { playing: boolean; size: number; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={playing ? 'Pause' : 'Play'}
      onClick={onClick}
      disabled={disabled}
      style={{ width: size, height: size }}
      className={`grid shrink-0 place-items-center rounded-full bg-[#e9b872] text-[#06050b] transition hover:brightness-110 active:scale-95 disabled:opacity-40 ${FOCUS}`}
    >
      {playing ? <Pause size={size > 36 ? 20 : 15} fill="currentColor" aria-hidden="true" /> : <Play size={size > 36 ? 20 : 15} fill="currentColor" className="ml-0.5" aria-hidden="true" />}
    </button>
  );
}

function Notices({ error, mic }: { error: string | null; mic: boolean }) {
  if (!error && !mic) return null;
  return (
    <div className="pointer-events-none absolute bottom-full left-0 mb-2 flex max-w-[min(20rem,calc(100vw-2rem))] flex-col items-start gap-1.5">
      {mic && (
        <div role="status" className="mp-fade pointer-events-auto flex items-center gap-2 rounded-lg border border-[#e9b872]/40 bg-[#0d0b16]/95 px-2.5 py-1.5 text-[11px] text-[#e9b872]">
          <span>Mic is on: music may be heard by others.</span>
          <button type="button" aria-label="Dismiss notice" onClick={dismissMicNotice} className={`grid h-4 w-4 place-items-center rounded-full text-[#e9b872]/70 hover:text-[#e9b872] ${FOCUS}`}>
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

/** Long titles slide on hover, but only if they are actually cut off. */
function measureMarquee(e: { currentTarget: HTMLElement }) {
  const wrap = e.currentTarget;
  const span = wrap.querySelector<HTMLElement>('.mp-title');
  if (!span) return;
  const over = span.scrollWidth - wrap.clientWidth;
  span.dataset.over = over > 1 ? 'true' : 'false';
  span.style.setProperty('--mp-shift', `${Math.max(0, over)}px`);
}
