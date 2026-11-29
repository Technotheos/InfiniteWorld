// The guide must be complete and consistent: unique topics, every GuideLink points somewhere, every table is rectangular.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { GUIDE } from '../src/studio/guideContent.ts';

const ids = GUIDE.map((t) => t.id);
assert.equal(new Set(ids).size, ids.length, 'duplicate topic ids');
for (const t of GUIDE) {
  assert.ok(t.title && t.lead && t.blocks.length, `${t.id} is empty`);
  for (const b of t.blocks) if (b.t === 'table') for (const r of b.rows) assert.equal(r.length, b.head.length, `${t.id}: a table row has the wrong number of cells`);
}
const dir = new URL('../src/studio/', import.meta.url);
for (const f of readdirSync(dir).filter((x) => x.endsWith('.tsx'))) {
  for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/<GuideLink topic="([^"]+)"/g)) assert.ok(ids.includes(m[1]), `${f}: unknown guide topic "${m[1]}"`);
  for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/openGuide\('([^']+)'\)/g)) assert.ok(ids.includes(m[1]), `${f}: unknown guide topic "${m[1]}"`);
}
console.log(`ok  guide: ${GUIDE.length} topics, links and tables consistent`);
