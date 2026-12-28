// Samples passed between labs: what is stored, and what is refused on the way back out.
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
const h = await import('../src/handoff/specimens.ts');

const s = { id: 'trace:ghost-memory/ev-hex', label: 'Memory dump', base: 0x1f0000, hex: '4d 5a 90 00' };
assert.equal(h.sendSpecimen(s), true);
assert.deepEqual(h.loadSpecimens(), [{ ...s, hex: '4d5a9000' }]);
assert.deepEqual(h.bytesOf(h.loadSpecimens()[0]), [0x4d, 0x5a, 0x90, 0]);

h.sendSpecimen(s);
assert.equal(h.loadSpecimens().length, 1, 'sending again replaces');
for (let i = 0; i < 20; i++) h.sendSpecimen({ ...s, id: `trace:x/${i}` });
assert.equal(h.loadSpecimens().length, h.MAX_SPECIMENS);

for (const bad of [{ ...s, hex: 'zz' }, { ...s, hex: '' }, { ...s, hex: 'abc' }, { ...s, base: -1 }, { ...s, id: '<img>' }, null, 7])
  assert.equal(h.cleanSpecimen(bad), null, JSON.stringify(bad));
assert.equal(h.sendSpecimen({ ...s, hex: 'aa'.repeat(2000) }), true);
assert.equal(h.loadSpecimens()[0].hex.length, h.MAX_SPECIMEN_BYTES * 2, 'long samples are cut');

store.set(h.SPECIMEN_KEY, 'not json');
assert.deepEqual(h.loadSpecimens(), []);
store.set(h.SPECIMEN_KEY, '[{"id":"a","hex":"<script>"}]');
assert.deepEqual(h.loadSpecimens(), []);
assert.deepEqual(h.removeSpecimen('nothing'), []);
console.log('handoff-test: ok');
