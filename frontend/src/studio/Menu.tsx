import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyEvent } from 'react';
import { createPortal } from 'react-dom';

export interface MenuOption<V extends string | number> {
  value: V;
  label: string;
  /** A second, dimmer line: what the option does. */
  hint?: string;
  disabled?: boolean;
}

interface Props<V extends string | number> {
  value: V;
  options: readonly MenuOption<V>[];
  onChange: (v: V) => void;
  /** What this menu chooses (read out by screen readers, e.g. "Key" or "Snare kit"). */
  label: string;
  disabled?: boolean;
  className?: string;
  /** Text to show when the value is not in the list. */
  placeholder?: string;
  /** Open to the right edge of the button instead of the left. */
  alignEnd?: boolean;
}

/**
 * A dropdown that matches the studio. The browser's own <select> list cannot be styled, so this draws its own,
 * and follows the standard "select-only combobox" keyboard pattern:
 *   Enter / Space / Down / Up open it · Up, Down, Home, End, PageUp, PageDown move · Enter or Space choose ·
 *   Escape closes · Tab closes · typing a letter jumps to a matching option.
 * The list is drawn at a fixed position over everything, so panels with their own scrolling cannot clip it.
 */
export function Menu<V extends string | number>({ value, options, onChange, label, disabled, className = '', placeholder = 'Choose…', alignEnd }: Props<V>) {
  const uid = useId();
  const listId = `${uid}-list`;
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; minWidth: number; maxHeight: number } | null>(null);

  const current = options.findIndex((o) => o.value === value);
  const shown = current >= 0 ? options[current]!.label : placeholder;
  const enabled = (i: number) => !options[i]?.disabled;

  const place = () => {
    const el = btn.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const flip = below < 180 && above > below; // not enough room underneath: open upwards
    const maxHeight = Math.max(140, Math.min(340, flip ? above : below));
    const width = Math.max(r.width, 160);
    const left = alignEnd ? Math.max(8, r.right - width) : Math.min(r.left, Math.max(8, window.innerWidth - width - 8));
    setPos(flip ? { left, bottom: window.innerHeight - r.top + 6, minWidth: r.width, maxHeight } : { left, top: r.bottom + 6, minWidth: r.width, maxHeight });
  };

  const openMenu = () => {
    if (disabled) return;
    setActive(current >= 0 && enabled(current) ? current : Math.max(0, options.findIndex((_, i) => enabled(i))));
    place();
    setOpen(true);
  };
  const close = () => setOpen(false);
  const choose = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    if (o.value !== value) onChange(o.value);
    close();
    btn.current?.focus();
  };

  /* keep the list attached to the button while the page or a panel scrolls */
  useLayoutEffect(() => {
    if (!open) return;
    place();
    const again = () => place();
    window.addEventListener('resize', again);
    window.addEventListener('scroll', again, true);
    return () => {
      window.removeEventListener('resize', again);
      window.removeEventListener('scroll', again, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  /* click or tap anywhere else closes it */
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !pop.current?.contains(t)) close();
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  /* the highlighted option stays in view */
  useEffect(() => {
    if (open) pop.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, pos]);

  const move = (from: number, dir: 1 | -1) => {
    let i = from;
    for (let n = 0; n < options.length; n++) {
      i += dir;
      if (i < 0 || i >= options.length) return from;
      if (enabled(i)) return i;
    }
    return from;
  };
  const edge = (end: boolean) => {
    const idx = options.map((_, i) => i).filter(enabled);
    return (end ? idx[idx.length - 1] : idx[0]) ?? active;
  };

  const key = (e: RKeyEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive(move(active, 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive(move(active, -1));
        break;
      case 'PageDown':
        e.preventDefault();
        setActive(Math.min(options.length - 1, active + 6));
        break;
      case 'PageUp':
        e.preventDefault();
        setActive(Math.max(0, active - 6));
        break;
      case 'Home':
        e.preventDefault();
        setActive(edge(false));
        break;
      case 'End':
        e.preventDefault();
        setActive(edge(true));
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        choose(active);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation(); // closing the list must not also close a dialog around it
        close();
        break;
      case 'Tab':
        close();
        break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          // typing jumps to the next option that starts with what you typed
          const now = Date.now();
          const t = typed.current;
          t.text = now - t.at > 700 ? e.key.toLowerCase() : t.text + e.key.toLowerCase();
          t.at = now;
          const from = t.text.length === 1 ? active + 1 : active;
          const order = [...options.keys()].map((_, k) => (from + k) % options.length);
          const hit = order.find((i) => enabled(i) && options[i]!.label.toLowerCase().startsWith(t.text));
          if (hit !== undefined) setActive(hit);
        }
    }
  };

  const host = btn.current?.closest('.sp-root') ?? document.body; // inside the studio so it inherits its colours

  return (
    <span className={`sp-menu ${className}`}>
      <button
        ref={btn}
        type="button"
        className={`sp-menu-btn${open ? ' open' : ''}`}
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${uid}-o${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={key}
      >
        <span className="sp-menu-val">{shown}</span>
        <i className="sp-menu-chev" aria-hidden="true" />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={pop}
            id={listId}
            role="listbox"
            aria-label={label}
            className="sp-menu-pop"
            style={{ left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.minWidth, maxHeight: pos.maxHeight }}
            onPointerDown={(e) => e.preventDefault()} // keep keyboard focus on the button
          >
            {options.map((o, i) => (
              <div
                key={String(o.value)}
                id={`${uid}-o${i}`}
                data-i={i}
                role="option"
                aria-selected={i === current}
                aria-disabled={o.disabled || undefined}
                className={`sp-menu-opt${i === active ? ' active' : ''}${i === current ? ' sel' : ''}${o.disabled ? ' off' : ''}`}
                onPointerEnter={() => !o.disabled && setActive(i)}
                onClick={() => choose(i)}
              >
                <span className="sp-menu-l">{o.label}</span>
                {o.hint && <span className="sp-menu-h">{o.hint}</span>}
                <i className="sp-menu-tick" aria-hidden="true" />
              </div>
            ))}
          </div>,
          host,
        )}
    </span>
  );
}
