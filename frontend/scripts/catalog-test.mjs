// The light catalogs that Home and the router use must match the lab content they stand in for.
import assert from 'node:assert/strict';

const names = (list) => list.map(({ id, title }) => ({ id, title }));
const load = (p) => import(`../src/${p}`);

const [chain, trace, td] = await Promise.all([load('game/chain-lab/missions.ts'), load('trace-lab/cases/index.ts'), load('teardown-lab/missions.ts')]);
assert.deepEqual((await load('game/chain-lab/catalog.ts')).MISSION_LIST, names(chain.MISSIONS), 'game/chain-lab/catalog.ts is out of date');
assert.deepEqual((await load('trace-lab/catalog.ts')).CASE_LIST, names(trace.CASES), 'trace-lab/catalog.ts is out of date');
assert.deepEqual((await load('teardown-lab/catalog.ts')).TEARDOWN_LIST, names(td.MISSIONS), 'teardown-lab/catalog.ts is out of date');
console.log('catalog-test: ok');
