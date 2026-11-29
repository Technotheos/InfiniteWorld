// Writes docs/STUDIO_MANUAL.md from the same content the in-app guide shows.
// Run:  node --experimental-strip-types --import ./scripts/ts-register.mjs scripts/make-manual.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { GUIDE } from '../src/studio/guideContent.ts';

const cell = (s) => s.replace(/\|/g, '\\|');
const lines = ['# Starship Studio manual', '', '_Generated from `frontend/src/studio/guideContent.ts`. Edit that file, not this one._', '', '## Contents', ''];
GUIDE.forEach((t, i) => lines.push(`${i + 1}. [${t.title}](#${t.title.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')}) – ${t.lead}`));
for (const t of GUIDE) {
  lines.push('', `## ${t.title}`, '', `*${t.lead}*`, '');
  for (const b of t.blocks) {
    if (b.t === 'p') lines.push(b.text, '');
    else if (b.t === 'steps') lines.push(...b.items.map((x, i) => `${i + 1}. ${x}`), '');
    else if (b.t === 'list') lines.push(...b.items.map((x) => `- ${x}`), '');
    else if (b.t === 'tip') lines.push(`> **Tip:** ${b.text}`, '');
    else if (b.t === 'warn') lines.push(`> **Careful:** ${b.text}`, '');
    else lines.push(`| ${b.head.join(' | ')} |`, `| ${b.head.map(() => '---').join(' | ')} |`, ...b.rows.map((r) => `| ${r.map(cell).join(' | ')} |`), '');
  }
}
mkdirSync(new URL('../../docs/', import.meta.url), { recursive: true });
writeFileSync(new URL('../../docs/STUDIO_MANUAL.md', import.meta.url), lines.join('\n'));
console.log('wrote docs/STUDIO_MANUAL.md');
