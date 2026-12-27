// The route table and the open-redirect guard. Pure functions: no browser needed.
// Run: node --experimental-strip-types --import ./scripts/ts-register.mjs scripts/router-test.mjs
import assert from 'node:assert/strict';
import { matchRoute, safeRedirectPath, canonicalPath, isCredentialRoute, paths } from '../src/router/routes.ts';
import { rememberIntent, takeIntent, clearIntent, nextParamFor, readNextParam } from '../src/router/intent.ts';

const ORIGIN = 'https://app.example.com';
const safe = (x) => safeRedirectPath(x, ORIGIN);

/* ---- every route in the brief resolves ---- */
assert.deepEqual(matchRoute('/'), { name: 'home' });
assert.deepEqual(matchRoute('/r/ABCDE'), { name: 'game', code: 'ABCDE' });
assert.deepEqual(matchRoute('/r/abcde23456'), { name: 'game', code: 'ABCDE23456' }, 'codes are case-insensitive');
assert.deepEqual(matchRoute('/studio'), { name: 'studio', code: null });
assert.deepEqual(matchRoute('/studio/QWER2345'), { name: 'studio', code: 'QWER2345' });
assert.deepEqual(matchRoute('/u/Alice'), { name: 'profile', username: 'alice' });
assert.deepEqual(matchRoute('/lab/trace'), { name: 'lab-trace', caseId: null });
assert.deepEqual(matchRoute('/lab/trace/golden-ticket'), { name: 'lab-trace', caseId: 'golden-ticket' });
assert.deepEqual(matchRoute('/invite/' + 'a'.repeat(32)), { name: 'invite', token: 'a'.repeat(32) });
assert.deepEqual(matchRoute('/lab/chain'), { name: 'lab-chain' });
assert.deepEqual(matchRoute('/lab/ai'), { name: 'lab-ai' });
assert.deepEqual(matchRoute('/lab/teardown'), { name: 'lab-teardown' });
assert.deepEqual(matchRoute('/lab/teardown/x'), { name: 'notfound' });
assert.deepEqual(matchRoute('/chat/trace-forensics'), { name: 'chat', room: 'trace-forensics' });
assert.deepEqual(matchRoute('/studio/'), { name: 'studio', code: null }, 'a trailing slash is ignored');

assert.deepEqual(matchRoute('/song/abc123def456'), { name: 'song', id: 'abc123def456' });
assert.equal(canonicalPath(matchRoute('/song/abc123def456')), '/song/abc123def456');
assert.equal(matchRoute('/song/no spaces').name, 'notfound');

/* ---- junk is a 404, never a half-parsed route ---- */
for (const bad of ['/r', '/r/', '/r/AB', '/r/ABCDEFGHIJKLM', '/r/AB%20CD', '/r/ABC/DEF', '/u/a', '/u/has space', '/u/' + 'x'.repeat(33),
  '/lab/trace/Bad_Case', '/lab/trace/a/b', '/chat/anything-else', '/invite/short', '/invite/' + 'a'.repeat(65), '/nope', '/r/../admin', '/%2e%2e/admin'])
  assert.equal(matchRoute(bad).name, 'notfound', `should be a 404: ${bad}`);

/* ---- builders round-trip, and canonicalise ---- */
assert.equal(paths.game('abcde'), '/r/ABCDE');
assert.equal(paths.profile('Alice'), '/u/alice');
assert.equal(canonicalPath(matchRoute('/r/abcde')), '/r/ABCDE');
for (const p of ['/', '/studio', '/studio/ABCDE', '/lab/trace/beacon', '/settings', '/admin', '/lab/chain', '/lab/ai', '/lab/teardown'])
  assert.equal(canonicalPath(matchRoute(p)), p);

/* ---- credentials are recognised ---- */
assert.equal(isCredentialRoute(matchRoute('/r/ABCDE')), true);
assert.equal(isCredentialRoute(matchRoute('/studio/ABCDE')), true);
assert.equal(isCredentialRoute(matchRoute('/invite/' + 'a'.repeat(32))), true);
assert.equal(isCredentialRoute(matchRoute('/studio')), false);
assert.equal(isCredentialRoute(matchRoute('/u/alice')), false);

/* ---- open-redirect guard ---- */
assert.equal(safe('/u/alice'), '/u/alice');
assert.equal(safe('/u/alice#top'), '/u/alice#top');
assert.equal(safe('/r/abcde'), '/r/ABCDE');
assert.equal(safe('/lab/trace/beacon?x=1'), '/lab/trace/beacon', 'the query string is dropped');
assert.equal(safe('/u/alice#a b'), '/u/alice', 'an odd fragment is dropped, not trusted');
for (const evil of [
  '//evil.com', '//evil.com/u/alice', '/\\evil.com', '\\\\evil.com', '/\\/evil.com', 'https://evil.com', 'https://app.example.com/u/alice',
  'http://localhost/u/alice', 'javascript:alert(1)', 'data:text/html,hi', '/\t/evil.com', '/\n/evil.com', '/u/alice\r\nSet-Cookie: x=1',
  '', ' /u/alice', 'u/alice', '/login', '/signup', '/does-not-exist', '/u/alice/../../admin/x', '/%2F%2Fevil.com', null, undefined, 42, {}, ['/u/alice'],
])
  assert.equal(safe(evil), null, `should be rejected: ${JSON.stringify(evil)}`);
assert.equal(safe('/' + 'a'.repeat(400)), null, 'over-long input is rejected');

/* ---- the remembered destination ---- */
clearIntent();
rememberIntent('/invite/' + 'a'.repeat(32));
assert.equal(takeIntent(), '/invite/' + 'a'.repeat(32));
assert.equal(takeIntent(), null, 'it is handed over once');
rememberIntent('//evil.com');
assert.equal(takeIntent(), null, 'an unsafe destination is never remembered');
rememberIntent('/login');
assert.equal(takeIntent(), null, 'sign-in is not a destination');

/* ---- credentials never travel in a ?next= query ---- */
assert.equal(nextParamFor('/u/alice'), '/u/alice');
assert.equal(nextParamFor('/r/ABCDE'), null);
assert.equal(nextParamFor('/studio/ABCDE'), null);
assert.equal(nextParamFor('/invite/' + 'a'.repeat(32)), null);
assert.equal(readNextParam('?next=%2Fu%2Falice'), '/u/alice');
assert.equal(readNextParam('?next=https%3A%2F%2Fevil.com'), null);
assert.equal(readNextParam('?next=%2F%2Fevil.com'), null);
assert.equal(readNextParam(''), null);

console.log('ok  router: routes, canonical paths, redirect guard, remembered destination');
