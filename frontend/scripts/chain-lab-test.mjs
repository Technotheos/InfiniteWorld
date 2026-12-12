// Chain Security Lab: mission data integrity and replay maths. Pure functions, no browser needed.
// Run: node --experimental-strip-types --import ./scripts/ts-register.mjs scripts/chain-lab-test.mjs
import assert from 'node:assert/strict';
import { MISSIONS, MAP_ORDER, NODE_POS, TEASERS } from '../src/game/chain-lab/missions.ts';
import { buildSteps, metricsAt, totalTime, arriveAt, startAt, badgesAt, techOf, stepIndexAt, STEP } from '../src/game/chain-lab/timeline.ts';
import { rankFor, BASE_XP, BONUS_XP } from '../src/game/chain-lab/progress.ts';

/* ---- the map and the mission list agree ---- */
assert.deepEqual(MISSIONS.map((m) => m.id), MAP_ORDER, 'MAP_ORDER lists every mission in order');
assert.equal(new Set(MISSIONS.map((m) => m.id)).size, MISSIONS.length, 'mission ids are unique');
for (const id of MAP_ORDER) assert.ok(NODE_POS[id], `${id} has a sector-map position`);
for (const tz of TEASERS) assert.ok(!MISSIONS.some((m) => m.id === tz.id), `${tz.id} is both a teaser and a mission`);
assert.equal(MISSIONS.length, 4, 'wormhole, aurora, nomad, ronin');

/* ---- full marks across every mission reach the top rank exactly ---- */
const perfect = (BASE_XP + 2 * BONUS_XP) * MISSIONS.length;
assert.equal(rankFor(perfect).title, 'Astronomer', 'a perfect run earns the top rank');
assert.equal(rankFor(perfect - 1).title, 'Cartographer', 'and one XP less does not');

const nonEmpty = (x, what) => assert.ok(typeof x === 'string' && x.trim().length > 0, `${what} must be non-empty text`);

for (const m of MISSIONS) {
  const tag = `[${m.id}]`;
  for (const f of ['title', 'chain', 'date', 'loss', 'vulnClass', 'tagline', 'sources']) nonEmpty(m[f], `${tag} ${f}`);
  assert.ok(m.story.length >= 3 && m.story.every((p) => p.trim()), `${tag} story has at least 3 paragraphs`);
  assert.ok(m.facts.length >= 3, `${tag} has facts`);
  assert.ok(m.watchFor.length >= 3, `${tag} has things to watch for`);
  assert.ok(m.lessons.length >= 3, `${tag} has lessons`);
  assert.ok(m.detect.length >= 3, `${tag} lists detection signals`);
  assert.ok(m.deepDive.length >= 3, `${tag} has a technical deep dive`);
  for (const d of m.deepDive) {
    nonEmpty(d.title, `${tag} deepDive title`);
    assert.ok(d.body.length > 80, `${tag} deepDive "${d.title}" is substantive`);
  }

  /* ---- actors ---- */
  const ids = m.actors.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, `${tag} actor ids are unique`);
  const spots = m.actors.map((a) => a.pos.join(','));
  assert.equal(new Set(spots).size, spots.length, `${tag} no two actors share a position`);
  for (const a of m.actors) assert.ok(a.pos.every(Number.isFinite), `${tag} actor ${a.id} has a finite position`);

  /* ---- meters ---- */
  assert.equal(m.meters.length, 2, `${tag} has a backing meter and a claims meter`);
  const meterIds = new Set(m.meters.map((x) => x.id));

  /* ---- steps ---- */
  assert.ok(m.steps.length >= 6, `${tag} has a real sequence of steps`);
  const blockable = m.steps.filter((s) => s.blockable);
  assert.equal(blockable.length, 1, `${tag} has exactly one blockable step`);
  const bi = m.steps.findIndex((s) => s.blockable);
  assert.ok(bi > 0, `${tag} the blocked step is not the first`);
  for (const [i, s] of m.steps.entries()) {
    const at = `${tag} step ${i + 1} "${s.title}"`;
    assert.ok(ids.includes(s.from) && ids.includes(s.to), `${at}: from/to are actors`);
    assert.notEqual(s.from, s.to, `${at}: a packet must travel`);
    for (const f of ['title', 'chip', 'detail']) nonEmpty(s[f], `${at} ${f}`);
    for (const k of Object.keys(s.after ?? {})) assert.ok(meterIds.has(k), `${at}: after sets unknown meter ${k}`);
    if (s.badge) assert.ok(ids.includes(s.badge.actor), `${at}: badge actor exists`);
    assert.ok(s.tech && (s.tech.call || s.tech.rows?.length), `${at}: has technical detail`);
    for (const c of s.tech?.checks ?? []) nonEmpty(c.label, `${at} check label`);
    for (const r of s.tech?.rows ?? []) {
      nonEmpty(r.k, `${at} row key`);
      nonEmpty(r.v, `${at} row value`);
    }
  }
  const b = m.steps[bi];
  nonEmpty(b.blockedText, `${tag} blockedText`);
  assert.equal(b.after, undefined, `${tag} the blocked step must not carry meter changes`);
  assert.ok(b.techBlocked?.checks?.some((c) => !c.pass && !c.skipped), `${tag} blocked step shows the check that fails`);
  assert.ok(b.tech?.checks?.some((c) => c.skipped), `${tag} the vulnerable run shows the check that was never run`);
  assert.equal(b.kind, 'bad', `${tag} the blocked step is an attack step`);
  assert.ok(m.steps.slice(0, bi).some((s) => s.kind === 'ok'), `${tag} an honest flow precedes the attack`);
  assert.ok(m.steps.some((s) => s.impact), `${tag} has an impact step`);

  /* ---- code audit ---- */
  const nums = m.code.lines.map((l) => l.n);
  assert.deepEqual(nums, nums.map((_, i) => i + 1), `${tag} code lines are numbered 1..n`);
  assert.ok(m.code.vulnerable.length >= 1 && m.code.vulnerable.length < nums.length, `${tag} some, not all, lines are vulnerable`);
  for (const n of m.code.vulnerable) assert.ok(nums.includes(n), `${tag} vulnerable line ${n} exists`);
  for (const l of m.code.lines) {
    if (!m.code.vulnerable.includes(l.n)) nonEmpty(l.note, `${tag} line ${l.n} needs a note for the wrong-line message`);
  }
  nonEmpty(m.code.hint, `${tag} hint`);
  nonEmpty(m.code.explain, `${tag} explain`);

  /* ---- patch choices ---- */
  assert.ok(m.fixes.length >= 3, `${tag} offers at least three patches`);
  assert.equal(m.fixes.filter((f) => f.correct).length, 1, `${tag} exactly one correct patch`);
  assert.equal(new Set(m.fixes.map((f) => f.id)).size, m.fixes.length, `${tag} patch ids are unique`);
  for (const f of m.fixes) for (const k of ['title', 'body', 'why']) nonEmpty(f[k], `${tag} fix ${f.id} ${k}`);

  /* ---- replay maths: original breaks the invariant, patched keeps it ---- */
  const orig = buildSteps(m, false);
  const patched = buildSteps(m, true);
  assert.equal(orig.length, m.steps.length, `${tag} original replay keeps every step`);
  assert.equal(patched.length, bi + 1, `${tag} patched replay stops at the blocked step`);
  assert.ok(patched[patched.length - 1].blocked, `${tag} last patched step is the blocked one`);
  assert.ok(patched.slice(0, -1).every((s) => !s.blocked), `${tag} only the last patched step is blocked`);
  assert.equal(techOf(patched[bi]), b.techBlocked, `${tag} patched replay shows the blocked detail`);
  assert.equal(techOf(orig[bi]), b.tech, `${tag} original replay shows the vulnerable detail`);

  const start = metricsAt(m, orig, 0);
  assert.ok(m.invariant.holds(start), `${tag} invariant holds before anything happens`);
  const endOrig = metricsAt(m, orig, totalTime(orig.length));
  assert.ok(!m.invariant.holds(endOrig), `${tag} invariant is violated at the end of the exploit`);
  assert.equal(m.status(endOrig).tone, 'bad', `${tag} status turns bad`);
  const endPatched = metricsAt(m, patched, totalTime(patched.length));
  assert.ok(m.invariant.holds(endPatched), `${tag} invariant holds in the patched replay`);
  assert.notEqual(m.status(endPatched).tone, 'bad', `${tag} status is not bad when patched`);
  // The honest flow keeps the invariant all the way up to the attack.
  const beforeAttack = metricsAt(m, orig, arriveAt(bi) - 0.01);
  assert.ok(m.invariant.holds(beforeAttack), `${tag} invariant holds right up to the attack`);
  // Meters never go backwards in time: scrubbing is deterministic.
  for (let t = 0; t <= totalTime(orig.length); t += 0.37) {
    const a = metricsAt(m, orig, t);
    const again = metricsAt(m, orig, t);
    assert.deepEqual(a, again, `${tag} metricsAt is a pure function of t`);
  }

  /* ---- timeline helpers ---- */
  assert.equal(stepIndexAt(orig.length, 0), 0);
  assert.equal(stepIndexAt(orig.length, 1e9), orig.length - 1, `${tag} stepIndexAt clamps`);
  for (let i = 0; i < orig.length; i++) {
    assert.ok(startAt(i) < arriveAt(i));
    assert.equal(stepIndexAt(orig.length, arriveAt(i) + 0.05), i, `${tag} seeking to step ${i + 1} lands on it`);
  }
  assert.ok(arriveAt(orig.length - 1) + 1.6 <= totalTime(orig.length), `${tag} the last step has time to settle`);
  const finalBadges = badgesAt(orig, totalTime(orig.length));
  assert.ok(Object.keys(finalBadges).length >= 1, `${tag} state badges appear during the replay`);
  // A blocked step sets no badge: the attack never took effect.
  if (b.badge) {
    const blockedBadge = badgesAt(patched, 1e9)[b.badge.actor];
    assert.ok(!blockedBadge || blockedBadge.text !== b.badge.text, `${tag} the blocked step leaves no badge behind`);
  }

  /* ---- bench ---- */
  const bench = m.bench;
  assert.ok(bench.controls.length >= 2, `${tag} bench has controls`);
  const defaults = Object.fromEntries(bench.controls.map((c) => [c.id, c.initial]));
  for (const c of bench.controls) {
    assert.ok(c.options.some((o) => o.v === c.initial), `${tag} bench control ${c.id} initial is a real option`);
    assert.ok(c.options.length >= 2, `${tag} bench control ${c.id} has choices`);
  }
  assert.equal(bench.run(defaults).verdict.tone, 'bad', `${tag} the bench opens on the vulnerable setup`);
  let seen = { ok: 0, bad: 0 };
  const combos = bench.controls.reduce((acc, c) => acc.flatMap((a) => c.options.map((o) => ({ ...a, [c.id]: o.v }))), [{}]);
  for (const v of combos) {
    const r = bench.run(v);
    assert.ok(r.rows.length >= 3, `${tag} bench ${JSON.stringify(v)} explains itself`);
    nonEmpty(r.verdict.text, `${tag} bench verdict`);
    seen[r.verdict.tone]++;
  }
  assert.ok(seen.ok > 0 && seen.bad > 0, `${tag} the bench can show both a safe and an unsafe outcome`);
}

/* ---- pacing: a full replay should not outstay its welcome ---- */
for (const m of MISSIONS) {
  const secs = totalTime(m.steps.length);
  assert.ok(secs < 45, `${m.id} replay is ${secs.toFixed(1)}s, keep it under 45s`);
}
assert.equal(STEP, 3.4, 'step pacing is part of the lesson design; change it deliberately');

console.log(`chain-lab: ${MISSIONS.length} missions, all checks passed`);
