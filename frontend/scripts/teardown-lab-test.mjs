// Teardown Bay: the toy machine, the three specimens and the verdict replays. Pure functions, no browser needed.
// Run: node --experimental-strip-types --import ./scripts/ts-register.mjs scripts/teardown-lab-test.mjs
import assert from 'node:assert/strict';
import { assemble } from '../src/teardown-lab/vm/asm.ts';
import { OPS, BY_OPCODE, formLength } from '../src/teardown-lab/vm/isa.ts';
import { Machine, runToEnd, resume, fmtBuf } from '../src/teardown-lab/vm/machine.ts';
import { decodeAt, listing, reachable } from '../src/teardown-lab/vm/disasm.ts';
import { SPECIMENS } from '../src/teardown-lab/vm/specimens.ts';
import { judgeInput, judgeCondition, BACKUPD_CORRECT_EFFECT, SAMPLE_UIDS, HOURS } from '../src/teardown-lab/verdict.ts';
import { MISSIONS, LAYERS } from '../src/teardown-lab/missions.ts';
import { xpFor } from '../src/teardown-lab/store.ts';

/* ---- the instruction table is consistent ---- */
assert.equal(new Set(OPS.map((o) => o.op)).size, OPS.length, 'opcodes are unique');
assert.equal(new Set(OPS.map((o) => `${o.mnemonic}|${o.form}`)).size, OPS.length, 'mnemonic+form pairs are unique');

/* ---- assembler and disassembler agree, instruction by instruction ---- */
const src = 'mov a, 5\nloop:\nadd a, 0x10\nload b, [0x80]\nstore [c], d\ncmp a, b\njnz loop\nhlt';
const { bytes, labels } = assemble(src);
assert.equal(labels.loop, 3);
let at = 0;
const seen = [];
while (at < bytes.length) { const i = decodeAt(bytes, at); seen.push(`${i.mnemonic} ${i.operands}`.trim()); at += i.len; }
assert.deepEqual(seen, ['mov a, 0x05', 'add a, 0x10', 'load b, [0x80]', 'store [c], d', 'cmp a, b', 'jnz 0x03', 'hlt']);
for (const o of OPS) assert.equal(BY_OPCODE[o.op].mnemonic, o.mnemonic);
assert.equal(decodeAt([0x77], 0).mnemonic, 'db', 'unknown opcodes decode as data');
assert.equal(decodeAt([0x01, 0x09, 0x00], 0).mnemonic, 'db', 'a bad register is not an instruction');

/* ---- CPU semantics ---- */
{
  const m = new Machine(assemble('mov a, 250\nadd a, 10\nhlt').bytes, { uid: 0, hour: 0, input: '' });
  while (!m.halted) m.step();
  assert.equal(m.regs[0], 4, 'add wraps at 256');
  const m2 = new Machine(assemble('mov a, 3\ncmp a, 5\nhlt').bytes, { uid: 0, hour: 0, input: '' });
  while (!m2.halted) m2.step();
  assert.equal(m2.cf, true, 'cmp 3,5 sets carry (below)');
  const m3 = new Machine(assemble('mov a, 0x81\nrol a, 1\nhlt').bytes, { uid: 0, hour: 0, input: '' });
  while (!m3.halted) m3.step();
  assert.equal(m3.regs[0], 0x03, 'rol brings the top bit round');
  const m4 = new Machine(assemble('mov a, 7\ncall f\nhlt\nf:\npush a\npop b\nret').bytes, { uid: 0, hour: 0, input: '' });
  while (!m4.halted) m4.step();
  assert.equal(m4.regs[1], 7, 'push/pop/call/ret');
  assert.equal(m4.sp, 0xff, 'the stack is balanced');
  const bad = new Machine([0x77], { uid: 0, hour: 0, input: '' });
  bad.step();
  assert.ok(bad.halted && bad.fault, 'an illegal instruction faults, it does not throw');
  const spin = runToEnd(assemble('l:\njmp l').bytes, { uid: 0, hour: 0, input: '' }, {}, 100);
  assert.ok(spin.fault && /limit/.test(spin.fault), 'an infinite loop hits the step limit');
}
assert.equal(fmtBuf([72, 105, 10, 0, 200]), '"Hi\\n\\0\\xc8"');

/* ---- debugger helpers ---- */
{
  const s = SPECIMENS.keygate;
  const m = new Machine(s.image, { ...s.defaultEnv, input: 'ZZZZZZ' }, s.files);
  const xorAt = (() => { for (let a = 0; a < s.textEnd;) { const i = decodeAt(s.image, a); if (i.mnemonic === 'xor' && i.operands === 'a, 0x13') return a; a += i.len; } })();
  const r = resume(m, { breakpoints: new Set([xorAt]), watches: [] });
  assert.equal(r.reason, 'breakpoint');
  assert.equal(m.ip, xorAt);
  const w = new Machine(s.image, s.defaultEnv, s.files);
  const wr = resume(w, { breakpoints: new Set(), watches: [0xe0] });
  assert.equal(wr.reason, 'watch', 'a watchpoint stops when the byte changes');
}

/* ---- specimens ---- */
for (const sp of Object.values(SPECIMENS)) {
  assert.ok(sp.image.length < 0xe0, `${sp.id} stays clear of the buffers`);
  assert.ok(sp.textEnd > 0 && sp.textEnd < sp.image.length, `${sp.id} has text and data`);
  assert.ok(sp.reveal.length >= 3, `${sp.id} explains itself`);
  // the text section is fully decodable by following flow, apart from deliberate junk
  const reach = reachable(sp.image, 0, sp.textEnd);
  assert.ok(reach.has(0), `${sp.id} entry is code`);
}

/* mission 1 */
{
  const s = SPECIMENS.keygate;
  assert.ok(judgeInput(s, 'R3PL4Y').pass, 'the key works');
  for (const bad of ['', 'R3PL4', 'R3PL4YY', 'r3pl4y', 'AAAAAA', 'R3PL4Z', 'X3PL4Y']) assert.ok(!judgeInput(s, bad).pass, `"${bad}" is denied`);
  // the check stops at the first wrong byte: a later byte being wrong costs more instructions than an early one
  const early = judgeInput(s, 'X3PL4Y').run.steps;
  const late = judgeInput(s, 'R3PL4Z').run.steps;
  assert.ok(late > early, 'mission 1 leaks how far you got (more steps for a longer correct prefix)');
  const t = judgeInput(s, 'R3PL4Y').run.trace.map((e) => e.name);
  assert.deepEqual(t, ['write', 'read', 'write', 'exit']);
  assert.equal(judgeInput(s, 'R3PL4Y').run.exitCode, 0);
  assert.equal(judgeInput(s, 'nope').run.exitCode, 1);
}

/* mission 2 */
{
  const s = SPECIMENS.keygate2;
  assert.ok(judgeInput(s, 'S1L3NT').pass, 'the obfuscated key works');
  assert.ok(!judgeInput(s, 'R3PL4Y').pass, 'the first key does not open the second lock');
  for (const bad of ['', 'S1L3N', 'S1L3NTT', 'AAAAAA', 'S1L3NU', 'T1L3NT']) assert.ok(!judgeInput(s, bad).pass, `"${bad}" is denied`);
  // no early exit: wrong at the start and wrong at the end take the same number of steps
  assert.equal(judgeInput(s, 'XXXXXX').run.steps, judgeInput(s, 'S1L3NX').run.steps, 'mission 2 has no timing leak');
  // the decoder leaves the real table in memory at 0xA0
  const m = new Machine(s.image, { ...s.defaultEnv, input: 'S1L3NT' }, s.files);
  while (!m.halted) m.step();
  const want = [...'S1L3NT'].map((ch, i) => ((ch.charCodeAt(0) ^ 0x6d) + i) & 255);
  assert.deepEqual([...m.mem.slice(s.image.length - 6, s.image.length)], want, 'the program decodes its own table in place');
  assert.notDeepEqual(s.image.slice(-6), want, 'and at rest the table is noise');
  // the "shortcut" is never executed
  const decoy = s.image.indexOf(0x46);
  const ran = new Set();
  const m2 = new Machine(s.image, { ...s.defaultEnv, input: 'AAAAAA' }, s.files);
  while (!m2.halted) { ran.add(m2.ip); m2.step(); }
  assert.ok(![...ran].some((a) => s.image[a] === 0x01 && s.image[a + 1] === 0 && s.image[a + 2] === 0x46), 'the decoy never runs');
  // linear sweep and follow-flow disagree (that is the point of the mission)
  const lin = listing(s.image, 0, s.textEnd, 'linear').filter((l) => l.kind === 'insn').length;
  const flow = listing(s.image, 0, s.textEnd, 'flow');
  assert.ok(flow.some((l) => l.kind === 'db'), 'follow-flow leaves the junk bytes as data');
  assert.notEqual(lin, flow.filter((l) => l.kind === 'insn').length);
}

/* mission 3 */
{
  const s = SPECIMENS.backupd;
  const quiet = runToEnd(s.image, s.defaultEnv, s.files);
  assert.equal(quiet.screen, 'backup ok\n');
  assert.equal(quiet.net.length, 0);
  const night = runToEnd(s.image, { uid: 0, hour: 23, input: '' }, s.files);
  assert.equal(night.net.length, 1);
  assert.equal(night.net[0].host, 0x42);
  assert.equal(String.fromCharCode(...night.net[0].data), 'K-7731-X');
  assert.equal(night.screen, 'backup ok\n', 'the visible output never changes');
  const truth = { uidFrom: 0, uidTo: 1, hourFrom: 22, hourTo: 3, effect: BACKUPD_CORRECT_EFFECT };
  const ok = judgeCondition(s, truth, BACKUPD_CORRECT_EFFECT);
  assert.ok(ok.pass, 'the true model passes');
  assert.equal(ok.checked, SAMPLE_UIDS.length * HOURS.length);
  assert.equal(ok.truth.flat().filter(Boolean).length, 2 * 6, 'two users x six hours leak');
  const noWrap = judgeCondition(s, { ...truth, hourFrom: 0, hourTo: 3 }, BACKUPD_CORRECT_EFFECT);
  assert.ok(!noWrap.pass && noWrap.mismatches.some((m) => m.hour === 23), 'forgetting the wrap is caught, with the hour that proves it');
  const wrongUid = judgeCondition(s, { ...truth, uidTo: 0 }, BACKUPD_CORRECT_EFFECT);
  assert.ok(!wrongUid.pass && wrongUid.mismatches.every((m) => m.uid === 1));
  const wrongEffect = judgeCondition(s, truth, 'log');
  assert.ok(!wrongEffect.pass && wrongEffect.effectOk === false && wrongEffect.mismatches.length === 0);
}

/* ---- missions and scoring ---- */
assert.equal(MISSIONS.length, 3);
assert.deepEqual(MISSIONS.map((m) => m.opens), ['logic', 'memory', 'core']);
assert.deepEqual(LAYERS.map((l) => l.id), ['shell', 'logic', 'memory', 'core']);
for (const m of MISSIONS) assert.equal(m.hints.length, 3, `${m.id} has three hints`);
assert.equal(xpFor(0, 0), 125);
assert.equal(xpFor(1, 0), 95);
assert.equal(xpFor(0, 3), 70);
assert.equal(xpFor(40, 3), 50, 'never below the floor');

console.log('teardown-lab: all checks passed');
