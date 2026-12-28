// Fails the build if what every visitor downloads first grows past its budget. Run after `npm run build`.
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const KB = 1024;
const BUDGET = { js: 210 * KB, css: 30 * KB }; // gzipped, what index.html loads up front
const LAZY = /(StudioLab|TeardownBay|TraceLab|ChainSecurityLab|AILab)-/;

const dist = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('index.html', dist), 'utf8');
const initial = [...html.matchAll(/(?:src|href)="\/?(assets\/[^"]+\.(js|css))"/g)].map((m) => ({ file: m[1], type: m[2] }));
const problems = [];

for (const type of ['js', 'css']) {
  const files = initial.filter((f) => f.type === type);
  if (!files.length) problems.push(`index.html loads no ${type}: has the build output changed?`);
  const size = files.reduce((n, f) => n + gzipSync(readFileSync(new URL(f.file, dist))).length, 0);
  console.log(`initial ${type}: ${(size / KB).toFixed(1)} KB gzipped (budget ${BUDGET[type] / KB} KB)`);
  if (size > BUDGET[type]) problems.push(`initial ${type} is over budget`);
}
for (const f of initial) if (LAZY.test(f.file)) problems.push(`${f.file} should load on demand, but index.html loads it up front`);

const built = readdirSync(new URL('assets/', dist));
for (const name of ['StudioLab', 'TeardownBay', 'TraceLab', 'ChainSecurityLab', 'AILab'])
  if (!built.some((f) => f.startsWith(`${name}-`) && f.endsWith('.js'))) problems.push(`${name} is no longer its own chunk`);
for (const f of built) if (/\.(wav|mp3|ogg|flac)$/i.test(f)) problems.push(`audio was bundled into the build: ${f}`);

// A lazy page's stylesheet that imports from another host fails to load when that host is blocked or down,
// and takes the whole page with it. Put such imports in CSS that loads up front.
for (const f of built.filter((n) => n.endsWith('.css') && LAZY.test(n)))
  if (/@import\s*(url\()?["']?https?:/.test(readFileSync(new URL(`assets/${f}`, dist), 'utf8'))) problems.push(`${f} imports from another host`);

if (problems.length) {
  console.error('check-bundle failed:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('check-bundle: ok');
