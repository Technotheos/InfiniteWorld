// Tests for src/studio/rollEdit.ts.  Run:  node --experimental-strip-types scripts/roll-test.mjs
import assert from 'node:assert/strict';
import * as R from '../src/studio/rollEdit.ts';
import * as T from '../src/studio/theory.ts';

const Am = { root: 9, scale: 'minor', lock: true };
const free = { ...Am, lock: false };
const LOOP = 64;
let ids = 0;
const N = (t, p, s, l, v = 100, by = 'me') => ({ id: ++ids, t, p, s, l, v, by });
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const types = (plan) => plan.msgs.map((m) => m.type);

ok('boxSelect picks notes that touch the box, on one track only', () => {
  const notes = [N(1, 60, 0, 4), N(1, 64, 8, 2), N(0, 60, 0, 4), N(1, 72, 0, 4)];
  const hit = R.boxSelect(notes, 1, { s0: 3, s1: 9, p0: 59, p1: 65 });
  assert.deepEqual(hit.sort(), [notes[0].id, notes[1].id].sort());
});

ok('selectInKey ignores out-of-key notes (lock off)', () => {
  const notes = [N(1, 69, 0, 2), N(1, 70, 4, 2), N(1, 72, 8, 2)]; // A, A#, C
  assert.equal(R.selectInKey(notes, 1, free).length, 2);
});

ok('copy keeps shape, paste moves it and clips at the end of the loop', () => {
  const notes = [N(1, 69, 4, 4), N(1, 72, 8, 4)];
  const clip = R.copyNotes(notes, notes.map((x) => x.id));
  assert.equal(clip.span, 8);
  assert.deepEqual(clip.notes.map((d) => d.s), [0, 4]);
  const d = R.pasteDrafts(clip, 60, Am, LOOP);
  assert.deepEqual(d.map((x) => [x.s, x.l]), [[60, 4]]); // second note would start at 64: outside
  assert.deepEqual(R.pasteDrafts(clip, 62, Am, LOOP).map((x) => x.l), [2]); // clipped, not dropped
});

ok('paste snaps pitches into a locked key', () => {
  const clip = { notes: [{ p: 70, s: 0, l: 2, v: 90 }], span: 2 };
  assert.ok(T.inScale(9, 'minor', R.pasteDrafts(clip, 0, Am, LOOP)[0].p));
});

ok('duplicateRange copies one bar forward', () => {
  const notes = [N(0, 57, 0, 4), N(0, 60, 4, 4), N(0, 64, 16, 4)];
  const d = R.duplicateRange(notes, 0, 0, 16, 16, Am, LOOP);
  assert.deepEqual(d.map((x) => x.s), [16, 20]);
});

ok('planOp add: batches of 32 and skips overlaps and out-of-key notes', () => {
  const notes = [N(1, 69, 0, 8)];
  const drafts = Array.from({ length: 40 }, (_, i) => ({ p: 69, s: 8 + i, l: 1, v: 100 }));
  const plan = R.planOp({ k: 'add', t: 1, notes: drafts }, notes, 'me', Am, LOOP);
  assert.deepEqual(plan.msgs.map((m) => m.payload.notes.length), [32, 8]);
  const bad = R.planOp({ k: 'add', t: 1, notes: [{ p: 69, s: 2, l: 2, v: 100 }, { p: 70, s: 20, l: 2, v: 100 }] }, notes, 'me', Am, LOOP);
  assert.equal(bad.msgs.length, 0);
  assert.equal(bad.skipped, 2);
});

ok('undo of your own add deletes it; it never deletes someone else\'s identical note', () => {
  const mine = N(1, 69, 0, 4, 100, 'me');
  const theirs = N(1, 72, 0, 4, 100, 'kai');
  const plan = R.planOp(R.invert({ k: 'add', t: 1, notes: [{ p: 69, s: 0, l: 4, v: 100 }, { p: 72, s: 0, l: 4, v: 100 }] }), [mine, theirs], 'me', Am, LOOP);
  assert.deepEqual(plan.msgs.map((m) => m.payload.ids), [[mine.id]]);
  assert.equal(plan.skipped, 1);
});

ok('a plain delete may remove someone else\'s note, as the server allows', () => {
  const theirs = N(1, 72, 0, 4, 100, 'kai');
  const plan = R.planOp({ k: 'del', t: 1, notes: [{ p: 72, s: 0, l: 4, v: 100 }] }, [theirs], 'me', Am, LOOP);
  assert.deepEqual(plan.msgs.map((m) => m.payload.ids), [[theirs.id]]);
  assert.deepEqual(R.invert({ k: 'del', t: 1, notes: [{ p: 72, s: 0, l: 4, v: 100 }] }).k, 'add'); // undoing a delete puts it back
});

ok('orderMoves puts the leading edge first, so a group can shift into its own footprint', () => {
  const notes = [N(0, 60, 0, 4), N(0, 60, 4, 4), N(0, 60, 8, 4)]; // three touching notes, shift right by 4
  const edits = notes.map((x) => ({ from: { p: x.p, s: x.s, l: x.l, v: x.v }, to: { p: x.p, s: x.s + 4, l: x.l, v: x.v } }));
  const naive = R.planOp({ k: 'edit', t: 0, edits }, notes, 'me', Am, LOOP);
  assert.ok(naive.skipped > 0); // front-to-back collides with the note ahead
  const ordered = R.planOp({ k: 'edit', t: 0, edits: R.orderMoves(edits, 4, 0) }, notes, 'me', Am, LOOP);
  assert.equal(ordered.skipped, 0);
  assert.equal(ordered.msgs.length, 3);
});

ok('undo of an edit is skipped when someone changed the note since', () => {
  const note = N(1, 69, 4, 4);
  const op = { k: 'edit', t: 1, edits: [{ from: { p: 69, s: 0, l: 4, v: 100 }, to: { p: 69, s: 4, l: 4, v: 100 } }] };
  const fine = R.planOp(R.invert(op), [note], 'me', Am, LOOP);
  assert.deepEqual(types(fine), ['note_move']);
  assert.deepEqual(fine.msgs[0].payload, { id: note.id, p: 69, s: 0 });
  const moved = { ...note, s: 8 }; // somebody else moved it
  const stale = R.planOp(R.invert(op), [moved], 'me', Am, LOOP);
  assert.equal(stale.msgs.length, 0);
  assert.equal(stale.skipped, 1);
});

ok('History: undo, redo, and a new action clears redo', () => {
  const h = new R.History();
  const a = { k: 'add', t: 0, notes: [{ p: 60, s: 0, l: 1, v: 100 }] };
  const b = { k: 'add', t: 0, notes: [{ p: 62, s: 4, l: 1, v: 100 }] };
  h.push(a); h.push(b);
  assert.deepEqual(h.undo(), R.invert(b));
  assert.ok(h.canRedo);
  assert.deepEqual(h.redo(), b);
  h.undo();
  h.push(a);
  assert.ok(!h.canRedo);
  const small = new R.History(3);
  for (let i = 0; i < 10; i++) small.push(a);
  let c = 0; while (small.undo()) c++;
  assert.equal(c, 3);
});

ok('quantize snaps to the grid, strength moves part of the way, stays inside the loop', () => {
  const notes = [N(1, 69, 3, 2), N(1, 72, 6, 2), N(1, 74, 62, 2)];
  const all = new Set(notes.map((x) => x.id));
  const e = R.quantizeEdits(notes, all, 4, 1, LOOP);
  assert.deepEqual(e.map((x) => x.to.s), [4, 8]); // 62 would round to 64, off the end: it is clamped back to 62, so it does not move
});

ok('quantize never pushes a note past the end', () => {
  const notes = [N(1, 69, 63, 1)];
  const e = R.quantizeEdits(notes, new Set([notes[0].id]), 4, 1, LOOP);
  assert.ok(e.every((x) => x.to.s + x.to.l <= LOOP));
  const lone = N(1, 69, 3, 1);
  const half = R.quantizeEdits([lone], new Set([lone.id]), 4, 0.5, LOOP);
  assert.equal(half[0].to.s, 4); // 3 -> 4 is one step; half of one step rounds to 4
  const far = N(1, 69, 6, 1);
  assert.equal(R.quantizeEdits([far], new Set([far.id]), 8, 0.5, LOOP)[0].to.s, 7); // 6 -> 8 is two steps; half is one
});

ok('transpose by scale degree stays in the key and keeps chord shape', () => {
  const chord = [N(0, 57, 0, 8), N(0, 60, 0, 8), N(0, 64, 0, 8)]; // A C E
  const e = R.transposeEdits(chord, new Set(chord.map((x) => x.id)), 1, 'scale', Am);
  assert.deepEqual(e.map((x) => x.to.p).sort((a, b) => a - b), [59, 62, 65]); // B D F
});

ok('transposing a chord up plans highest first, so nothing lands on an unmoved note', () => {
  const chord = [N(0, 60, 0, 8), N(0, 62, 0, 8)]; // C D, up one degree -> D E
  const e = R.transposeEdits(chord, new Set(chord.map((x) => x.id)), 1, 'scale', Am);
  const plan = R.planOp({ k: 'edit', t: 0, edits: e }, chord, 'me', Am, LOOP);
  assert.equal(plan.skipped, 0);
  assert.equal(plan.msgs.length, 2);
});

ok('transpose is refused whole when any note would leave the range', () => {
  const notes = [N(0, 94, 0, 2), N(0, 60, 0, 2)];
  assert.equal(R.transposeEdits(notes, new Set(notes.map((x) => x.id)), 1, 'octave', free), null);
});

ok('a semitone transpose with the lock on is refused (it would leave the key)', () => {
  const notes = [N(0, 57, 0, 2)];
  assert.equal(R.transposeEdits(notes, new Set([notes[0].id]), 1, 'semi', Am), null); // A -> A#
  assert.ok(R.transposeEdits(notes, new Set([notes[0].id]), 12, 'semi', Am));
});

ok('humanize is deterministic, bounded, and leaves timing alone', () => {
  const notes = Array.from({ length: 20 }, (_, i) => N(1, 69, i * 2, 1, 100));
  const all = new Set(notes.map((x) => x.id));
  const a = R.humanizeEdits(notes, all, 50, 7);
  const b = R.humanizeEdits(notes, all, 50, 7);
  assert.deepEqual(a, b);
  for (const e of a) {
    assert.ok(Math.abs(e.to.v - e.from.v) <= 20 && e.to.v >= 1 && e.to.v <= 127);
    assert.equal(e.to.s, e.from.s); assert.equal(e.to.p, e.from.p);
  }
  assert.equal(R.humanizeEdits(notes, all, 0, 7).length, 0);
});

ok('per-track cap is enforced in the plan (and a full track does not block another)', () => {
  const full = Array.from({ length: T.MAX_NOTES_PER_TRACK }, (_, i) => N(1, 60 + (i % 12), (i * 3) % 60 + 0, 1)).filter((x, i, a) => a.findIndex((y) => y.p === x.p && y.s === x.s) === i);
  // pad to exactly the cap with distinct (p, s) pairs
  let k = 0; while (full.length < T.MAX_NOTES_PER_TRACK) full.push(N(1, 30 + (k % 30), 40 + Math.floor(k / 30), 1)), k++;
  assert.equal(full.length, T.MAX_NOTES_PER_TRACK);
  const refused = R.planOp({ k: 'add', t: 1, notes: [{ p: 69, s: 63, l: 1, v: 100 }] }, full, 'me', free, LOOP);
  assert.equal(refused.msgs.length, 0);
  const other = R.planOp({ k: 'add', t: 2, notes: [{ p: 33, s: 0, l: 1, v: 100 }] }, full, 'me', Am, LOOP);
  assert.equal(other.msgs.length, 1);
});

ok('paced sender keeps adds under the server limit and delivers everything in order', () => {
  const sent = []; const jobs = [];
  const s = R.createPacedSender((t, p) => sent.push([t, p]), (fn, ms) => jobs.push([fn, ms]));
  s.push([{ type: 'note_add', payload: 1 }, { type: 'note_move', payload: 2 }, { type: 'note_del', payload: 3 }]);
  assert.equal(sent.length, 1);
  while (jobs.length) jobs.shift()[0]();
  assert.deepEqual(sent.map((x) => x[0]), ['note_add', 'note_move', 'note_del']);
  assert.equal(s.pending, 0);
});

console.log(`\n${n} roll tests passed`);
