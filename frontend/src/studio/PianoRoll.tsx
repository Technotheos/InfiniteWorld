import { useEffect, useRef, useState, type KeyboardEvent as RKeyEvent, type PointerEvent as RPointerEvent } from 'react';
import { GuideLink } from './Guide';
import { Menu } from './Menu';
import {
  boxSelect,
  copyNotes,
  createPacedSender,
  duplicateRange,
  History,
  humanizeEdits,
  orderMoves,
  pasteDrafts,
  planOp,
  quantizeEdits,
  selectAll,
  selectInKey,
  SNAPS,
  snapSteps,
  transposeEdits,
  type Clip,
  type Draft,
  type Op,
  type SnapId,
} from './rollEdit';
import { channelOfMelodic, type MusicState, type StudioClock } from './audio';
import { ChordTools } from './ChordTools';
import { instrumentIsSampled, instrumentStatus } from './instruments';
import { PRODUCER_COLORS, type StudioMember, type StudioSend } from './studioApi';
import {
  inScale,
  instrumentsForTrack,
  isBlackKey,
  keyLabel,
  lockPitch,
  MELODIC_TRACKS,
  noteName,
  PITCH_MAX,
  PITCH_MIN,
  ROOTS,
  SCALES,
  SCALE_IDS,
  STEPS_PER_BAR,
  TRACK_VIEW_LOW,
  usesFlats,
  VIEW_ROWS,
  MAX_BARS,
  type Key,
  type Note,
  type NoteDraft,
} from './theory';

const STEP_W = 22; // px per sixteenth at 100% zoom
const ZOOMS = [0.5, 0.75, 1, 1.5, 2] as const;
const INSTRUMENT_HINT: Record<string, string> = {
  piano: 'Warm, soft. Good for sad chords',
  epiano: 'Rounded, a little dreamy',
  pad: 'Slow and wide. Fills the background',
  pluck: 'Short and plucked, like a guitar',
  bell: 'Bright and glassy. Good for toplines',
  lead: 'Sharp synth for melodies',
  sub808: 'Deep bass that glides between notes',
};
const ROW_H = 16; // px per semitone
const KEYS_W = 58; // px for the keyboard column
const VIEW_LOW_MAX = PITCH_MAX - VIEW_ROWS + 1;
const DEFAULT_LEN = [4, 2, 4]; // a new note's length in sixteenths, per track, until you stretch one

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hashName = (n: string) => [...n].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 8;

interface Props {
  music: MusicState;
  roomKey: Key;
  members: StudioMember[];
  you: string;
  canEdit: boolean;
  isHost: boolean;
  clock: StudioClock;
  send: StudioSend;
  solo: ReadonlySet<number>;
  onSolo: (channel: number) => void;
  onPreview: (track: number, midi: number, vel?: number) => void;
}

interface Drag {
  id: number; // the note under the pointer
  ids: number[]; // everything that moves with it (the selection)
  kind: 'move' | 'resize';
  x0: number;
  y0: number;
  ds: number;
  dp: number;
  dl: number;
}
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  add: boolean;
}
interface Making {
  p: number;
  s: number;
  l: number;
  dragged: boolean;
}

/** Piano Roll: the shared melody editor. Notes take the colour of whoever placed them and appear for everyone live. */
export function PianoRoll({ music, roomKey, members, you, canEdit, isHost, clock, send, solo, onSolo, onPreview }: Props) {
  const [track, setTrack] = useState(0);
  const [tool, setTool] = useState<'draw' | 'select' | 'erase'>('draw');
  const [viewLow, setViewLow] = useState<number[]>([...TRACK_VIEW_LOW]);
  const [sel, setSel] = useState<ReadonlySet<number>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [making, setMaking] = useState<Making | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [cursor, setCursor] = useState(0); // where the chord tools and paste drop things, in steps
  const [follow, setFollow] = useState(true);
  const [kc, setKc] = useState<{ p: number; s: number } | null>(null); // keyboard cursor, shown while the grid has focus
  const [lastLen, setLastLen] = useState<number[]>(DEFAULT_LEN);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [zoomI, setZoomI] = useState(2);
  const [snap, setSnap] = useState<SnapId>('1/16');
  const [strength, setStrength] = useState(100);
  const [human, setHuman] = useState(30);
  const [notice, setNotice] = useState('');
  const [, bump] = useState(0); // re-render when the undo history changes

  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<number> | null>(null);
  const busy = useRef(false);
  busy.current = drag !== null || making !== null || box !== null;

  const sw = STEP_W * ZOOMS[zoomI]!; // px per sixteenth at the current zoom
  const grid = snapSteps(snap);
  const loopSteps = music.bars * STEPS_PER_BAR;
  const low = viewLow[track]!;
  const rows = Array.from({ length: VIEW_ROWS }, (_, i) => low + VIEW_ROWS - 1 - i); // top row = highest pitch
  const flats = usesFlats(roomKey.root, roomKey.scale);
  const mine = music.notes.filter((n) => n.t === track);
  const others = music.notes.filter((n) => n.t !== track);
  const ch = channelOfMelodic(track);
  const instr = music.instr[track] ?? 'piano';
  const iStatus = instrumentStatus(instr);
  const selHere = mine.filter((n) => sel.has(n.id));

  /* ---- your own history, and a paced sender so bulk edits stay under the server's rate limits ---- */
  const sendRef = useRef(send);
  sendRef.current = send;
  const sender = useRef(createPacedSender((t, p) => sendRef.current(t, p))).current;
  const history = useRef(new History(100)).current;
  const clipRef = useRef<Clip | null>(null);
  useEffect(() => () => sender.clear(), [sender]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(''), 4500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const noun = (n: number) => `${n} note${n === 1 ? '' : 's'}`;

  /** Plan an operation against the pattern as it is now, send it, and remember it for undo. */
  const run = (op: Op, record = true): boolean => {
    if (!canEdit) return false;
    const multi = op.k === 'group' || (op.k === 'edit' ? op.edits.length > 1 : op.notes.length > 1);
    if ((multi || !record) && sender.pending > 0) {
      setNotice('Still applying your last edit. Try again in a moment.');
      return false;
    }
    const plan = planOp(op, music.notes, you, roomKey, loopSteps);
    if (!plan.msgs.length) {
      setNotice(plan.skipped ? 'Nothing changed. Those notes would overlap, leave the key, or have been changed by someone else.' : 'Nothing to change.');
      return false;
    }
    sender.push(plan.msgs);
    if (record) history.push(op);
    if (plan.skipped) setNotice(`${noun(plan.skipped)} could not be changed (overlap, out of key, or edited by someone else).`);
    bump((n) => n + 1);
    return true;
  };

  const undo = () => {
    const op = history.undo();
    if (!op) return setNotice('Nothing to undo.');
    run(op, false);
    bump((n) => n + 1);
  };
  const redo = () => {
    const op = history.redo();
    if (!op) return setNotice('Nothing to redo.');
    run(op, false);
    bump((n) => n + 1);
  };

  /** Chord tools send their own replace (delete, then add). Pass it straight through, but remember it as one undo step. */
  const groupRef = useRef<Op[]>([]);
  const sendTracked = (type: string, payload?: unknown) => {
    if (type === 'note_del' || type === 'note_add') {
      const first = groupRef.current.length === 0;
      if (type === 'note_del') {
        const ids = new Set((payload as { ids: number[] }).ids);
        for (let t = 0; t < 3; t++) {
          const gone = music.notes.filter((n) => n.t === t && ids.has(n.id));
          if (gone.length) groupRef.current.push({ k: 'del', t, notes: gone.map(draftOf) });
        }
      } else {
        const p = payload as { t: number; notes: NoteDraft[] };
        groupRef.current.push({ k: 'add', t: p.t, notes: p.notes.map((d) => ({ p: d.p, s: d.s, l: d.l, v: d.v ?? 100 })) });
      }
      if (first) {
        // everything the tool sends in this click lands in one undo step
        queueMicrotask(() => {
          const ops = groupRef.current;
          groupRef.current = [];
          if (ops.length) {
            history.push(ops.length === 1 ? ops[0]! : { k: 'group', ops });
            bump((n) => n + 1);
          }
        });
      }
    }
    send(type, payload);
  };

  const colorOf = (owner: string) => {
    const m = members.find((x) => x.name === owner);
    return PRODUCER_COLORS[m ? m.color % 8 : hashName(owner)]!;
  };

  /* notes that arrive after you joined pop in, so you can see who just played something */
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(music.notes.map((n) => n.id));
      return;
    }
    const add = music.notes.filter((n) => !seen.current!.has(n.id));
    if (!add.length) return;
    add.forEach((n) => seen.current!.add(n.id));
    setFresh((f) => new Set([...f, ...add.map((n) => n.id)]));
    const t = window.setTimeout(() => setFresh(new Set()), 900);
    return () => window.clearTimeout(t);
  }, [music.notes]);

  /* the selection goes away with its notes */
  useEffect(() => {
    if (sel.size === 0) return;
    const alive = new Set(music.notes.map((n) => n.id));
    if ([...sel].some((id) => !alive.has(id))) setSel(new Set([...sel].filter((id) => alive.has(id))));
  }, [music.notes, sel]);

  /* the playhead follows the room's clock; the view follows the playhead */
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const k = (((clock.beat() * 4) % loopSteps) + loopSteps) % loopSteps;
      const x = k * sw;
      if (headRef.current) headRef.current.style.transform = `translateX(${x}px)`;
      const sc = scrollRef.current;
      if (follow && clock.playing && sc && !busy.current) {
        const left = sc.scrollLeft;
        if (x + KEYS_W < left + KEYS_W || x + KEYS_W > left + sc.clientWidth - 40) sc.scrollLeft = Math.max(0, x - 60);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [clock, loopSteps, follow, sw]);

  /* ---- geometry -------------------------------------------------------------------- */

  const at = (e: { clientX: number; clientY: number }) => {
    const r = gridRef.current!.getBoundingClientRect();
    const s = clamp(Math.floor((e.clientX - r.left) / sw), 0, loopSteps - 1);
    const row = clamp(Math.floor((e.clientY - r.top) / ROW_H), 0, VIEW_ROWS - 1);
    return { s, p: low + VIEW_ROWS - 1 - row };
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = gridRef.current!.getBoundingClientRect();
    return { x: clamp(e.clientX - r.left, 0, loopSteps * sw), y: clamp(e.clientY - r.top, 0, VIEW_ROWS * ROW_H) };
  };

  /** Longest length (up to `want`) a note at (p, s) can have without running into the next note of that pitch. */
  const fitLen = (p: number, s: number, want: number) => {
    const next = Math.min(loopSteps, ...mine.filter((n) => n.p === p && n.s > s).map((n) => n.s));
    return Math.max(1, Math.min(want, next - s));
  };
  const occupied = (p: number, s: number) => mine.some((n) => n.p === p && n.s <= s && s < n.s + n.l);

  const addNote = (p: number, s: number, l: number) => run({ k: 'add', t: track, notes: [{ p, s, l, v: 100 }] });

  /* ---- drawing on empty grid, and the selection box ----------------------------------- */

  const gridDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    gridRef.current?.focus({ preventScroll: true });
    const { s: s1, p } = at(e);
    const pp = lockPitch(roomKey, p);
    onPreview(track, pp);
    if (tool === 'select') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const { x, y } = local(e);
      setBox({ x0: x, y0: y, x1: x, y1: y, add: e.shiftKey || e.ctrlKey || e.metaKey });
      return;
    }
    if (!canEdit || tool === 'erase' || occupied(pp, s1)) return;
    const s = Math.floor(s1 / grid) * grid;
    setSel(new Set());
    e.currentTarget.setPointerCapture(e.pointerId);
    setMaking({ p: pp, s, l: fitLen(pp, s, Math.max(lastLen[track]!, 1)), dragged: false });
  };
  const gridMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (box) {
      const { x, y } = local(e);
      setBox({ ...box, x1: x, y1: y });
      return;
    }
    if (!making) return;
    const { s } = at(e);
    const end = Math.ceil((s + 1) / grid) * grid;
    const l = clamp(Math.max(1, end - making.s), 1, fitLen(making.p, making.s, loopSteps));
    if (making.dragged || s !== making.s) setMaking({ ...making, l, dragged: true }); // a plain click keeps the remembered length
  };
  const gridUp = () => {
    if (box) {
      const small = Math.abs(box.x1 - box.x0) < 4 && Math.abs(box.y1 - box.y0) < 4;
      if (small) {
        if (!box.add) setSel(new Set());
      } else {
        const rowOfY = (y: number) => low + VIEW_ROWS - 1 - clamp(Math.floor(y / ROW_H), 0, VIEW_ROWS - 1);
        const ids = boxSelect(music.notes, track, {
          s0: Math.floor(Math.min(box.x0, box.x1) / sw),
          s1: Math.floor(Math.max(box.x0, box.x1) / sw),
          p0: rowOfY(Math.max(box.y0, box.y1)),
          p1: rowOfY(Math.min(box.y0, box.y1)),
        });
        setSel(new Set(box.add ? [...sel, ...ids] : ids));
      }
      setBox(null);
      return;
    }
    if (!making) return;
    addNote(making.p, making.s, making.l);
    if (making.dragged) setLastLen((a) => a.map((v, i) => (i === track ? making.l : v)));
    setMaking(null);
  };

  /* ---- moving, resizing, erasing, selecting notes ---------------------------------------- */

  /** How far the dragged group has really moved: the whole group stops at the edge together, so a chord keeps its shape. */
  const moveDelta = (d: Drag) => {
    const picked = music.notes.filter((n) => d.ids.includes(n.id));
    if (!picked.length) return { ds: 0, dp: 0 };
    const minS = Math.min(...picked.map((n) => n.s));
    const maxEnd = Math.max(...picked.map((n) => n.s + n.l));
    const minP = Math.min(...picked.map((n) => n.p));
    const maxP = Math.max(...picked.map((n) => n.p));
    return { ds: clamp(d.ds, -minS, loopSteps - maxEnd), dp: clamp(d.dp, PITCH_MIN - minP, PITCH_MAX - maxP) };
  };

  const noteDown = (e: RPointerEvent<HTMLDivElement>, n: Note) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    onPreview(track, n.p, n.v);
    if (tool === 'erase') {
      if (canEdit) run({ k: 'del', t: track, notes: [draftOf(n)] });
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      setSel((s) => {
        const next = new Set(s);
        next.has(n.id) ? next.delete(n.id) : next.add(n.id);
        return next;
      });
      return;
    }
    const ids = sel.has(n.id) ? mine.filter((x) => sel.has(x.id)).map((x) => x.id) : [n.id];
    if (!sel.has(n.id)) setSel(new Set([n.id]));
    if (!canEdit) return;
    const r = e.currentTarget.getBoundingClientRect();
    const kind = e.clientX > r.right - 7 ? 'resize' : 'move'; // the right edge is the handle
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: n.id, ids, kind, x0: e.clientX, y0: e.clientY, ds: 0, dp: 0, dl: 0 });
  };
  const noteMove = (e: RPointerEvent<HTMLDivElement>, n: Note) => {
    if (!drag || drag.id !== n.id) return;
    const dx = Math.round(Math.round((e.clientX - drag.x0) / sw) / grid) * grid; // moves in whole snap units
    const dy = -Math.round((e.clientY - drag.y0) / ROW_H);
    setDrag(drag.kind === 'resize' ? { ...drag, dl: dx } : { ...drag, ds: dx, dp: dy });
  };
  const noteUp = (n: Note) => {
    if (!drag || drag.id !== n.id) return;
    const d = drag;
    setDrag(null);
    const picked = music.notes.filter((x) => d.ids.includes(x.id));
    if (d.kind === 'resize') {
      const edits = picked
        .map((x) => ({ from: draftOf(x), to: { ...draftOf(x), l: clamp(x.l + d.dl, 1, loopSteps - x.s) } }))
        .filter((e) => e.to.l !== e.from.l);
      if (edits.length && run({ k: 'edit', t: track, edits })) setLastLen((a) => a.map((v, i) => (i === track ? clamp(n.l + d.dl, 1, loopSteps - n.s) : v)));
      return;
    }
    const { ds, dp } = moveDelta(d);
    const edits = picked
      .map((x) => ({ from: draftOf(x), to: { ...draftOf(x), s: x.s + ds, p: dp === 0 ? x.p : lockPitch(roomKey, x.p + dp) } }))
      .filter((e) => e.to.s !== e.from.s || e.to.p !== e.from.p);
    if (edits.length && run({ k: 'edit', t: track, edits: orderMoves(edits, ds, dp) }) && dp !== 0) onPreview(track, lockPitch(roomKey, n.p + dp), n.v);
  };

  /* ---- actions on the selection (or the whole track when nothing is selected) ------------ */

  const targets = (): Note[] => (selHere.length ? selHere : mine);
  const targetIds = () => new Set(targets().map((n) => n.id));
  const scopeLabel = selHere.length ? `${noun(selHere.length)} selected` : `all ${noun(mine.length)} on this track`;

  const deleteSelection = () => {
    if (!selHere.length) return;
    if (run({ k: 'del', t: track, notes: selHere.map(draftOf) })) setSel(new Set());
  };
  const copy = () => {
    const c = copyNotes(music.notes, selHere.map((n) => n.id));
    clipRef.current = c;
    setNotice(c ? `Copied ${noun(c.notes.length)}.` : 'Select some notes to copy first.');
  };
  const cut = () => {
    copy();
    deleteSelection();
  };
  const paste = () => {
    const c = clipRef.current;
    if (!c) return setNotice('Nothing copied yet.');
    const drafts = pasteDrafts(c, cursor, roomKey, loopSteps);
    if (!drafts.length) return setNotice('There is no room for that at the cursor. Click the ruler to move it.');
    if (run({ k: 'add', t: track, notes: drafts })) setCursor(Math.min(loopSteps - 1, cursor + Math.ceil(c.span / 4) * 4));
  };
  const duplicateSelection = () => {
    const c = copyNotes(music.notes, selHere.map((n) => n.id));
    if (!c) return setNotice('Select some notes to duplicate first.');
    const first = Math.min(...selHere.map((n) => n.s));
    const drafts = pasteDrafts(c, first + Math.ceil(c.span / 4) * 4, roomKey, loopSteps);
    if (!drafts.length) return setNotice('There is no room after the selection.');
    run({ k: 'add', t: track, notes: drafts });
  };
  const duplicateBar = () => {
    const bar = Math.floor((selHere.length ? Math.min(...selHere.map((n) => n.s)) : cursor) / STEPS_PER_BAR);
    if ((bar + 1) * STEPS_PER_BAR >= loopSteps) return setNotice('There is no bar after this one. The host can make the pattern longer.');
    const drafts = duplicateRange(music.notes, track, bar * STEPS_PER_BAR, (bar + 1) * STEPS_PER_BAR, STEPS_PER_BAR, roomKey, loopSteps);
    if (!drafts.length) return setNotice(`Bar ${bar + 1} has no notes on this track.`);
    run({ k: 'add', t: track, notes: drafts });
  };
  const quantize = () => {
    const edits = quantizeEdits(music.notes, targetIds(), grid, strength / 100, loopSteps);
    if (!edits.length) return setNotice(`Already on the ${snap} grid.`);
    const right = edits.filter((e) => e.to.s > e.from.s);
    const left = edits.filter((e) => e.to.s < e.from.s);
    run({ k: 'edit', t: track, edits: [...orderMoves(right, 1, 0), ...orderMoves(left, -1, 0)] });
  };
  const transpose = (steps: number, octave: boolean) => {
    const mode = octave ? 'octave' : roomKey.lock ? 'scale' : 'semi';
    const edits = transposeEdits(music.notes, targetIds(), steps, mode, roomKey);
    if (!edits) return setNotice(octave ? 'That would take a note out of the playable range.' : 'That would take a note out of range or out of the key.');
    if (edits.length) run({ k: 'edit', t: track, edits });
  };
  const humanize = () => {
    const edits = humanizeEdits(music.notes, targetIds(), human, Date.now());
    if (!edits.length) return setNotice(human === 0 ? 'Raise the amount first.' : 'Nothing changed.');
    run({ k: 'edit', t: track, edits });
  };

  /** The next pitch up or down that the lock allows (any semitone when the lock is off). */
  const stepPitch = (p: number, dir: 1 | -1) => {
    let q = p + dir;
    while (q >= PITCH_MIN && q <= PITCH_MAX && roomKey.lock && !inScale(roomKey.root, roomKey.scale, q)) q += dir;
    return q >= PITCH_MIN && q <= PITCH_MAX ? q : p;
  };

  const noteKey = (e: RKeyEvent<HTMLDivElement>, n: Note) => {
    if (!canEdit) return;
    const shift = e.shiftKey;
    const group = sel.has(n.id) && selHere.length > 1 ? selHere : [n];
    switch (e.key) {
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        run({ k: 'del', t: track, notes: group.map(draftOf) });
        break;
      case 'ArrowUp':
      case 'ArrowDown': {
        e.preventDefault();
        const dir = e.key === 'ArrowUp' ? 1 : -1;
        const edits = transposeEdits(music.notes, new Set(group.map((x) => x.id)), dir, roomKey.lock ? 'scale' : 'semi', roomKey);
        if (edits?.length && run({ k: 'edit', t: track, edits })) onPreview(track, stepPitch(n.p, dir as 1 | -1), n.v);
        break;
      }
      case 'ArrowLeft':
      case 'ArrowRight': {
        e.preventDefault();
        const d = e.key === 'ArrowRight' ? 1 : -1;
        const edits = group
          .map((x) => ({ from: draftOf(x), to: shift ? { ...draftOf(x), l: clamp(x.l + d, 1, loopSteps - x.s) } : { ...draftOf(x), s: clamp(x.s + d, 0, loopSteps - x.l) } }))
          .filter((x) => x.to.l !== x.from.l || x.to.s !== x.from.s);
        if (edits.length) run({ k: 'edit', t: track, edits: shift ? edits : orderMoves(edits, d, 0) });
        break;
      }
      case 'Enter':
      case ' ':
        e.preventDefault();
        onPreview(track, n.p, n.v);
        break;
    }
  };

  /** Shortcuts for the whole panel: undo, redo, select all, copy, cut, paste, duplicate. */
  const shortcut = (e: RKeyEvent<HTMLElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.key === 'Escape') {
      setSel(new Set());
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    } else if (k === 'y') {
      e.preventDefault();
      redo();
    } else if (k === 'a') {
      e.preventDefault();
      setSel(new Set(selectAll(music.notes, track)));
    } else if (k === 'c') {
      e.preventDefault();
      copy();
    } else if (k === 'x') {
      e.preventDefault();
      cut();
    } else if (k === 'v') {
      e.preventDefault();
      paste();
    } else if (k === 'd') {
      e.preventDefault();
      duplicateSelection();
    }
  };

  /* ---- keyboard cursor on the empty grid -------------------------------------------- */

  const gridKey = (e: RKeyEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return; // keys on a note belong to the note
    if (e.ctrlKey || e.metaKey) return; // shortcuts are handled by the panel
    if ((e.key === 'Delete' || e.key === 'Backspace') && selHere.length) {
      e.preventDefault();
      deleteSelection();
      return;
    }
    const cur = kc ?? { p: lockPitch(roomKey, low + 12), s: 0 };
    let { p, s } = cur;
    switch (e.key) {
      case 'ArrowUp':
        p = stepPitch(p, 1);
        break;
      case 'ArrowDown':
        p = stepPitch(p, -1);
        break;
      case 'ArrowLeft':
        s = clamp(s - (e.shiftKey ? 4 : grid), 0, loopSteps - 1);
        break;
      case 'ArrowRight':
        s = clamp(s + (e.shiftKey ? 4 : grid), 0, loopSteps - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (canEdit && !occupied(p, s)) addNote(p, s, fitLen(p, s, lastLen[track]!));
        onPreview(track, p);
        return;
      default:
        return;
    }
    e.preventDefault();
    if (p < low) setViewLow((v) => v.map((x, i) => (i === track ? clamp(p - 2, PITCH_MIN, VIEW_LOW_MAX) : x)));
    if (p > low + VIEW_ROWS - 1) setViewLow((v) => v.map((x, i) => (i === track ? clamp(p - VIEW_ROWS + 3, PITCH_MIN, VIEW_LOW_MAX) : x)));
    setKc({ p, s });
    onPreview(track, p);
    const sc = scrollRef.current;
    if (sc) {
      const x = s * sw;
      if (x < sc.scrollLeft) sc.scrollLeft = x;
      else if (x + KEYS_W + sw > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = x + KEYS_W + sw * 2 - sc.clientWidth;
    }
  };

  const shiftView = (dir: 1 | -1) => setViewLow((v) => v.map((x, i) => (i === track ? clamp(x + dir * 12, PITCH_MIN, VIEW_LOW_MAX) : x)));
  const above = mine.filter((n) => n.p > low + VIEW_ROWS - 1).length;
  const below = mine.filter((n) => n.p < low).length;

  const rulerDown = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const s = clamp(Math.floor((e.clientX - r.left) / sw), 0, loopSteps - 1);
    setCursor(Math.floor(s / 4) * 4); // the cursor snaps to the beat
  };

  /* ---- render ------------------------------------------------------------------------ */

  const groupMove = drag && drag.kind === 'move' ? moveDelta(drag) : null;
  const place = (n: Note) => {
    let s = n.s;
    let p = n.p;
    let l = n.l;
    if (drag && drag.ids.includes(n.id)) {
      if (drag.kind === 'move' && groupMove) {
        s = n.s + groupMove.ds;
        p = groupMove.dp === 0 ? n.p : lockPitch(roomKey, n.p + groupMove.dp);
      } else if (drag.kind === 'resize') l = clamp(n.l + drag.dl, 1, loopSteps - n.s);
    }
    return { s, p, l };
  };
  const rowOf = (p: number) => low + VIEW_ROWS - 1 - p;
  const visible = (p: number) => p >= low && p <= low + VIEW_ROWS - 1;

  const sendKey = (k: Partial<Key>) => send('key', { root: roomKey.root, scale: roomKey.scale, lock: roomKey.lock, ...k });
  const needSel = !canEdit || mine.length === 0;
  const boxStyle = box && { left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) };

  return (
    <section id="sp-roll" className="sp-panel sp-roll" aria-label="Piano roll" onKeyDown={shortcut}>
      <header className="sp-panel-h">
        <span className="sp-idx" aria-hidden="true">02</span>
        <h2>Piano Roll</h2>
        <GuideLink topic="roll" />
        <span className="sp-sub">
          {canEdit ? 'Draw to add, drag to move, drag the right edge to stretch. Everyone sees notes appear live.' : 'Listeners can watch the roll; producers edit it.'}
        </span>
        <span className="sp-notice" role="status" aria-live="polite">{notice}</span>
      </header>

      <div className="sp-tools" role="group" aria-label="Piano roll track">
        <div className="sp-seg" role="group" aria-label="Track">
          {MELODIC_TRACKS.map((t, i) => (
            <button key={t.id} type="button" className={track === i ? 'on' : ''} aria-pressed={track === i} onClick={() => { setTrack(i); setSel(new Set()); }}>
              {t.label}
              {music.notes.some((n) => n.t === i) ? ` · ${music.notes.filter((n) => n.t === i).length}` : ''}
            </button>
          ))}
        </div>
        <div className="sp-seg" role="group" aria-label="Tool">
          <button type="button" className={tool === 'draw' ? 'on' : ''} aria-pressed={tool === 'draw'} onClick={() => setTool('draw')} title="Click empty space to add a note. Click a note to select it and drag to move.">Draw</button>
          <button type="button" className={tool === 'select' ? 'on' : ''} aria-pressed={tool === 'select'} onClick={() => setTool('select')} title="Drag a box around notes to select them. Shift-click adds or removes one.">Select</button>
          <button type="button" className={tool === 'erase' ? 'on' : ''} aria-pressed={tool === 'erase'} onClick={() => setTool('erase')} title="Click a note to delete it">Erase</button>
        </div>
        <div className="sp-seg" role="group" aria-label="History">
          <button type="button" onClick={undo} disabled={!canEdit || !history.canUndo} title="Undo your last change (Ctrl+Z). It only undoes yours, never someone else's.">↶ Undo</button>
          <button type="button" onClick={redo} disabled={!canEdit || !history.canRedo} title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
        </div>
        <div className="sp-seg" role="group" aria-label="Octave view">
          <button type="button" onClick={() => shiftView(1)} disabled={low >= VIEW_LOW_MAX} aria-label={`Show higher notes${above ? `, ${above} note${above > 1 ? 's' : ''} up there` : ''}`}>▲ Octave{above ? ` (${above})` : ''}</button>
          <button type="button" onClick={() => shiftView(-1)} disabled={low <= PITCH_MIN} aria-label={`Show lower notes${below ? `, ${below} note${below > 1 ? 's' : ''} down there` : ''}`}>▼ Octave{below ? ` (${below})` : ''}</button>
        </div>
        <div className="sp-seg" role="group" aria-label="Zoom">
          <button type="button" onClick={() => setZoomI((z) => Math.max(0, z - 1))} disabled={zoomI === 0} aria-label="Zoom out">−</button>
          <button type="button" className="sp-zoomv" onClick={() => setZoomI(2)} title="Reset zoom" aria-label={`Zoom ${Math.round(ZOOMS[zoomI]! * 100)} percent. Press to reset.`}>{Math.round(ZOOMS[zoomI]! * 100)}%</button>
          <button type="button" onClick={() => setZoomI((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoomI === ZOOMS.length - 1} aria-label="Zoom in">+</button>
        </div>
        <label className="sp-check sp-inline">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          Follow playhead
        </label>
      </div>

      <div className="sp-tools sp-edit" role="group" aria-label="Editing tools">
        <div className="sp-cluster">
          <span className="sp-cl">Select</span>
          <button type="button" className="sp-btn small ghost" onClick={() => setSel(new Set(selectAll(music.notes, track)))} disabled={!mine.length} title="Ctrl+A">All</button>
          <button type="button" className="sp-btn small ghost" onClick={() => setSel(new Set(selectInKey(music.notes, track, roomKey)))} disabled={!mine.length} title="Every note that belongs to the key">In key</button>
          <button type="button" className="sp-btn small ghost" onClick={() => setSel(new Set())} disabled={!selHere.length}>None</button>
          <span className="sp-count" aria-live="polite">{selHere.length ? `${selHere.length} selected` : ''}</span>
        </div>
        <div className="sp-cluster">
          <span className="sp-cl">Clipboard</span>
          <button type="button" className="sp-btn small ghost" onClick={copy} disabled={!selHere.length} title="Ctrl+C">Copy</button>
          <button type="button" className="sp-btn small ghost" onClick={cut} disabled={!canEdit || !selHere.length} title="Ctrl+X">Cut</button>
          <button type="button" className="sp-btn small ghost" onClick={paste} disabled={!canEdit} title="Pastes at the cursor flag on the ruler (Ctrl+V)">Paste</button>
          <button type="button" className="sp-btn small ghost" onClick={duplicateSelection} disabled={!canEdit || !selHere.length} title="Copy the selection right after itself (Ctrl+D)">Duplicate</button>
          <button type="button" className="sp-btn small ghost" onClick={duplicateBar} disabled={!canEdit} title="Copy this bar (the cursor's, or the selection's) into the next one">Bar →</button>
          <button type="button" className="sp-btn small ghost danger" onClick={deleteSelection} disabled={!canEdit || !selHere.length} title="Delete">Delete</button>
        </div>
        <div className="sp-cluster">
          <span className="sp-cl">Shape</span>
          <label className="sp-field">
            Snap
            <span className="sp-seg" role="group" aria-label="Snap to grid">
              {SNAPS.map((s) => (
                <button key={s.id} type="button" className={snap === s.id ? 'on' : ''} aria-pressed={snap === s.id} onClick={() => setSnap(s.id)}>{s.label}</button>
              ))}
            </span>
          </label>
          <label className="sp-field">
            Strength
            <Menu
              label="Quantize strength"
              value={strength}
              onChange={setStrength}
              options={[
                { value: 100, label: '100%', hint: 'Land exactly on the grid' },
                { value: 75, label: '75%', hint: 'Mostly tidy, a little loose' },
                { value: 50, label: '50%', hint: 'Halfway: keeps the feel' },
              ]}
            />
          </label>
          <button type="button" className="sp-btn small" onClick={quantize} disabled={needSel} title={`Snap ${scopeLabel} to the ${snap} grid`}>Quantize</button>
        </div>
        <div className="sp-cluster">
          <span className="sp-cl">Transpose</span>
          <span className="sp-seg" role="group" aria-label="Transpose">
            <button type="button" onClick={() => transpose(-1, true)} disabled={needSel} aria-label="Down an octave" title="Down an octave">8va ↓</button>
            <button type="button" onClick={() => transpose(-1, false)} disabled={needSel} aria-label={roomKey.lock ? 'Down one scale step' : 'Down a semitone'} title={roomKey.lock ? 'Down one step of the scale' : 'Down a semitone'}>↓</button>
            <button type="button" onClick={() => transpose(1, false)} disabled={needSel} aria-label={roomKey.lock ? 'Up one scale step' : 'Up a semitone'} title={roomKey.lock ? 'Up one step of the scale' : 'Up a semitone'}>↑</button>
            <button type="button" onClick={() => transpose(1, true)} disabled={needSel} aria-label="Up an octave" title="Up an octave">8va ↑</button>
          </span>
        </div>
        <div className="sp-cluster">
          <span className="sp-cl">Feel</span>
          <label className="sp-vol">
            <input type="range" className="sp-fader" min={0} max={100} value={human} onChange={(e) => setHuman(Number(e.target.value))} aria-label="Humanize amount" />
            {human}%
          </label>
          <button type="button" className="sp-btn small" onClick={humanize} disabled={needSel} title={`Vary the loudness of ${scopeLabel} a little, the way a hand would`}>Humanize</button>
        </div>
      </div>

      <div className="sp-tools" role="group" aria-label="Key and pattern length">
        <label className="sp-field">
          Key
          <Menu label="Key" value={roomKey.root} disabled={!canEdit} onChange={(root) => sendKey({ root })} options={ROOTS.map((r) => ({ value: r.id, label: r.label }))} />
          <Menu label="Scale" value={roomKey.scale} disabled={!canEdit} onChange={(scale) => sendKey({ scale })} options={SCALE_IDS.map((s) => ({ value: s, label: SCALES[s]!.label }))} />
        </label>
        <label className="sp-check sp-inline">
          <input type="checkbox" checked={roomKey.lock} disabled={!canEdit} onChange={(e) => sendKey({ lock: e.target.checked })} />
          Key lock
        </label>
        <span className="sp-sub" role="status">
          {keyLabel(roomKey)} · {roomKey.lock ? 'notes snap to the key' : 'lock off: any note, out-of-key rows are only dimmed'}
        </span>
        <label className="sp-field">
          Length
          {isHost ? (
            <Menu label="Pattern length in bars" value={music.bars} onChange={(n) => send('bars', { n })} options={Array.from({ length: MAX_BARS }, (_, i) => ({ value: i + 1, label: `${i + 1} bar${i ? 's' : ''}` }))} />
          ) : (
            <b title="Only the host changes the pattern length">{music.bars} bar{music.bars > 1 ? 's' : ''}</b>
          )}
        </label>
        {isHost && (
          <button type="button" className="sp-link danger" onClick={() => send('note_clear', { t: track })} disabled={!mine.length}>
            Clear {MELODIC_TRACKS[track]!.label.toLowerCase()}
          </button>
        )}
      </div>

      <div className="sp-tools sp-strip" role="group" aria-label={`${MELODIC_TRACKS[track]!.label} channel`}>
        <label className="sp-field">
          Instrument
          <Menu label={`${MELODIC_TRACKS[track]!.label} instrument`} value={instr} disabled={!canEdit} onChange={(id) => send('instr', { t: track, id })} options={instrumentsForTrack(track).map((i) => ({ value: i.id, label: i.label, hint: INSTRUMENT_HINT[i.id] }))} />
        </label>
        <span className="sp-sub sp-instr-status" role="status">
          {instrumentIsSampled(instr) ? 'recorded samples' : iStatus === 'loading' ? 'loading…' : 'built-in synth'}
        </span>
        <label className="sp-vol">
          Vol
          <input type="range" className="sp-fader" min={0} max={100} value={music.nvol[track] ?? 80} disabled={!canEdit} onChange={(e) => send('nmix', { t: track, vol: Number(e.target.value) })} aria-label={`${MELODIC_TRACKS[track]!.label} volume`} />
        </label>
        <button type="button" className={`sp-ms${music.nmute[track] ? ' on' : ''}`} aria-pressed={music.nmute[track]} aria-label={`Mute ${MELODIC_TRACKS[track]!.label} for everyone`} title="Mute for everyone" disabled={!canEdit} onClick={() => send('nmix', { t: track, mute: !music.nmute[track] })}>M</button>
        <button type="button" className={`sp-ms solo${solo.has(ch) ? ' on' : ''}`} aria-pressed={solo.has(ch)} aria-label={`Solo ${MELODIC_TRACKS[track]!.label} (only you hear this)`} title="Solo for you only" onClick={() => onSolo(ch)}>S</button>
        <label className="sp-vol">
          Reverb
          <input type="range" className="sp-fader" min={0} max={100} value={music.send[ch]?.[0] ?? 0} disabled={!canEdit} onChange={(e) => send('send', { c: ch, rev: Number(e.target.value) })} aria-label={`${MELODIC_TRACKS[track]!.label} reverb send`} />
        </label>
        <label className="sp-vol">
          Delay
          <input type="range" className="sp-fader" min={0} max={100} value={music.send[ch]?.[1] ?? 0} disabled={!canEdit} onChange={(e) => send('send', { c: ch, dly: Number(e.target.value) })} aria-label={`${MELODIC_TRACKS[track]!.label} delay send`} />
        </label>
      </div>

      <div className="sp-roll-scroll" ref={scrollRef}>
        <div className="sp-roll-inner" style={{ width: KEYS_W + loopSteps * sw, ['--sw' as string]: `${sw}px`, ['--rh' as string]: `${ROW_H}px`, ['--kw' as string]: `${KEYS_W}px` }}>
          {/* ruler: bar and beat numbers. Click to set where the next chord or paste lands. */}
          <div className="sp-roll-ruler" style={{ paddingLeft: KEYS_W }}>
            <div className="sp-roll-ruler-in" style={{ width: loopSteps * sw }} onPointerDown={rulerDown} title="Click to set where the next chord or paste is dropped">
              {Array.from({ length: music.bars * 4 }, (_, b) => (
                <span key={b} className={b % 4 === 0 ? 'bar' : ''} style={{ left: b * 4 * sw }}>
                  {b % 4 === 0 ? b / 4 + 1 : zoomI >= 2 ? `${(b % 4) + 1}` : ''}
                </span>
              ))}
              <i className="sp-roll-cursor-flag" style={{ left: cursor * sw }} aria-hidden="true" />
            </div>
          </div>

          <div className="sp-roll-body">
            <div className="sp-roll-keys" aria-hidden="true">
              {rows.map((p) => (
                <button
                  key={p}
                  type="button"
                  tabIndex={-1}
                  className={`sp-roll-key${isBlackKey(p) ? ' blk' : ''}${inScale(roomKey.root, roomKey.scale, p) ? '' : ' out'}${(p - roomKey.root) % 12 === 0 ? ' root' : ''}`}
                  onPointerDown={() => onPreview(track, p)}
                >
                  {p % 12 === 0 || (p - roomKey.root) % 12 === 0 ? noteName(p, flats) : ''}
                </button>
              ))}
            </div>

            <div
              className={`sp-roll-grid tool-${tool}`}
              ref={gridRef}
              style={{ width: loopSteps * sw, height: VIEW_ROWS * ROW_H }}
              tabIndex={0}
              role="group"
              aria-label={`${MELODIC_TRACKS[track]!.label} notes. Arrow keys move the cursor, Enter adds a note. Select a note and press Delete to remove it.`}
              onPointerDown={gridDown}
              onPointerMove={gridMove}
              onPointerUp={gridUp}
              onPointerCancel={() => {
                setMaking(null);
                setBox(null);
              }}
              onKeyDown={gridKey}
              onBlur={() => setKc(null)}
            >
              {rows.map((p, i) => (
                <div key={p} className={`sp-roll-row${isBlackKey(p) ? ' blk' : ''}${inScale(roomKey.root, roomKey.scale, p) ? '' : roomKey.lock ? ' out' : ' out free'}${(p - roomKey.root) % 12 === 0 ? ' root' : ''}`} style={{ top: i * ROW_H }} />
              ))}
              {/* the other tracks, faint, so you can write a melody against the chords */}
              {others.filter((n) => visible(n.p)).map((n) => (
                <div key={n.id} className="sp-note ghost" style={{ left: n.s * sw, top: rowOf(n.p) * ROW_H, width: n.l * sw - 2, ['--c' as string]: colorOf(n.by) }} aria-hidden="true" />
              ))}
              {mine.filter((n) => visible(place(n).p)).map((n) => {
                const pl = place(n);
                const oot = !inScale(roomKey.root, roomKey.scale, pl.p);
                return (
                  <div
                    key={n.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={sel.has(n.id)}
                    aria-label={`${noteName(n.p, flats)}, step ${n.s + 1}, length ${n.l}, velocity ${n.v}, placed by ${n.by}${oot ? ', outside the key' : ''}${sel.has(n.id) ? ', selected' : ''}`}
                    className={`sp-note${sel.has(n.id) ? ' sel' : ''}${oot ? ' oot' : ''}${fresh.has(n.id) ? ' fresh' : ''}${drag?.ids.includes(n.id) ? ' dragging' : ''}${n.by === you ? ' mine' : ''}`}
                    style={{ left: pl.s * sw, top: rowOf(pl.p) * ROW_H, width: pl.l * sw - 2, ['--c' as string]: colorOf(n.by), ['--vel' as string]: n.v / 127 }}
                    onPointerDown={(e) => noteDown(e, n)}
                    onPointerMove={(e) => noteMove(e, n)}
                    onPointerUp={() => noteUp(n)}
                    onPointerCancel={() => setDrag(null)}
                    onDoubleClick={() => canEdit && tool === 'draw' && run({ k: 'del', t: track, notes: [draftOf(n)] })}
                    onKeyDown={(e) => noteKey(e, n)}
                    onFocus={() => !sel.has(n.id) && setSel(new Set([n.id]))}
                    title={`${noteName(n.p, flats)} · ${n.by}`}
                  >
                    {pl.l * sw > 34 && <span className="sp-note-l">{noteName(pl.p, flats)}</span>}
                    <i className="sp-note-h" aria-hidden="true" />
                  </div>
                );
              })}
              {making && visible(making.p) && (
                <div className="sp-note making" style={{ left: making.s * sw, top: rowOf(making.p) * ROW_H, width: making.l * sw - 2, ['--c' as string]: colorOf(you) }} aria-hidden="true" />
              )}
              {box && boxStyle && <div className="sp-roll-box" style={boxStyle} aria-hidden="true" />}
              {kc && visible(kc.p) && <div className="sp-roll-kc" style={{ left: kc.s * sw, top: rowOf(kc.p) * ROW_H, width: sw, height: ROW_H }} aria-hidden="true" />}
              <i className="sp-roll-cursor" style={{ left: cursor * sw }} aria-hidden="true" />
              <div className="sp-roll-head" ref={headRef} aria-hidden="true" />
            </div>
          </div>

          {/* velocity lane for the track being edited */}
          <div className="sp-roll-vel" style={{ paddingLeft: KEYS_W }}>
            <span className="sp-roll-vel-l" aria-hidden="true">Vel</span>
            <div className="sp-roll-vel-in" style={{ width: loopSteps * sw }}>
              {mine.map((n) => (
                <VelBar key={n.id} note={n} sw={sw} color={colorOf(n.by)} canEdit={canEdit} onVel={(v) => send('note_vel', { id: n.id, v })} label={`${noteName(n.p, flats)} at step ${n.s + 1}`} />
              ))}
            </div>
          </div>
        </div>
      </div>

      <ChordTools
        roomKey={roomKey}
        music={music}
        track={track}
        cursor={cursor}
        setCursor={setCursor}
        canEdit={canEdit}
        isHost={isHost}
        send={sendTracked}
        onPreview={onPreview}
        onShowTrack={setTrack}
      />

      <ul className="sp-legend" aria-label="Producers">
        {members.filter((m) => m.role !== 'listener').map((m) => (
          <li key={m.name}>
            <i style={{ background: PRODUCER_COLORS[m.color % 8] }} />
            {m.name}
          </li>
        ))}
      </ul>
    </section>
  );
}

const draftOf = (n: Note): Draft => ({ p: n.p, s: n.s, l: n.l, v: n.v });

/** One note's velocity: drag up for harder, down for softer, or use the arrow keys. */
function VelBar({ note, sw, color, canEdit, onVel, label }: { note: Note; sw: number; color: string; canEdit: boolean; onVel: (v: number) => void; label: string }) {
  const [live, setLive] = useState<number | null>(null);
  const last = useRef({ at: 0, v: 0 });
  const v = live ?? note.v;
  const fromPointer = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return clamp(Math.round((1 - (e.clientY - r.top) / r.height) * 127), 1, 127);
  };
  const push = (val: number, force: boolean) => {
    const now = performance.now();
    if (!force && (now - last.current.at < 45 || Math.abs(val - last.current.v) < 2)) return; // stay under the server's rate limit
    last.current = { at: now, v: val };
    onVel(val);
  };
  return (
    <div
      className="sp-vbar"
      role="slider"
      tabIndex={0}
      aria-label={`Velocity of ${label}`}
      aria-valuemin={1}
      aria-valuemax={127}
      aria-valuenow={note.v}
      style={{ left: note.s * sw, width: Math.min(14, Math.max(6, note.l * sw - 2)), ['--c' as string]: color }}
      onPointerDown={(e) => {
        if (!canEdit) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const val = fromPointer(e);
        setLive(val);
        push(val, true);
      }}
      onPointerMove={(e) => {
        if (live === null) return;
        const val = fromPointer(e);
        setLive(val);
        push(val, false);
      }}
      onPointerUp={(e) => {
        if (live === null) return;
        push(fromPointer(e), true);
        setLive(null);
      }}
      onPointerCancel={() => setLive(null)}
      onKeyDown={(e) => {
        if (!canEdit || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        onVel(clamp(note.v + (e.key === 'ArrowUp' ? 8 : -8), 1, 127));
      }}
    >
      <i style={{ height: `${(v / 127) * 100}%` }} />
    </div>
  );
}
