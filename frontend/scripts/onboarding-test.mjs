// The welcome tour's logic: recommendations, validation, username ideas and what it stores.
// Run: node --experimental-strip-types --import ./scripts/ts-register.mjs scripts/onboarding-test.mjs
import assert from 'node:assert/strict';
import {
  INTEREST_IDS, INTERESTS, recommend, prefsForVibe, validateUsername, validateEmail, validatePassword, passwordStrength,
  suggestUsernames, sanitizeProfile, loadWelcome, saveWelcome, hasSeenWelcome, markWelcomeSeen, USERNAME_RE,
} from '../src/onboarding/profile.ts';
import { matchRoute } from '../src/router/routes.ts';

// A tiny in-memory stand-in for localStorage.
const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), m };
};

/* ---- every suggested destination is a real route (not a 404) ---- */
for (const i of INTERESTS) assert.notEqual(matchRoute(i.path).name, 'notfound', `${i.id} points at a real page: ${i.path}`);
assert.equal(INTERESTS.length, INTEREST_IDS.length);

/* ---- recommendation: first pick wins, experience only changes the wording ---- */
assert.equal(recommend([], null).path, '/');
assert.equal(recommend(['ai', 'music'], 'new').path, '/lab/ai');
assert.equal(recommend(['music', 'ai'], 'pro').path, '/studio');
assert.notEqual(recommend(['security'], 'new').why, recommend(['security'], 'pro').why);
assert.equal(recommend(['security'], 'new').path, recommend(['security'], 'pro').path);

/* ---- motion styles map onto the three existing display settings ---- */
assert.deepEqual(prefsForVibe('full'), { starfield: true, warp: true, ambient: true });
assert.deepEqual(prefsForVibe('calm'), { starfield: true, warp: false, ambient: false });
assert.deepEqual(prefsForVibe('minimal'), { starfield: false, warp: false, ambient: false });

/* ---- validation mirrors the server rules ---- */
assert.equal(validateUsername('abc'), null);
assert.equal(validateUsername('  quiet_comet42 '), null, 'spaces around are trimmed like the form does');
for (const bad of ['', 'ab', 'x'.repeat(33), 'has space', 'semi;colon', 'emoji😀name']) assert.ok(validateUsername(bad), `rejected: ${bad}`);
assert.equal(validateEmail('a@b.co'), null);
for (const bad of ['', 'nope', 'a@b', '@b.co', 'a b@c.de', 'a@' + 'b'.repeat(260) + '.com']) assert.ok(validateEmail(bad), `rejected: ${bad}`);
assert.ok(validatePassword('short'));
assert.equal(validatePassword('a-long-enough-pass'), null);
assert.ok(validatePassword('x'.repeat(73)), 'over 72 bytes');
assert.ok(validatePassword('é'.repeat(37)), '37 two-byte characters is 74 bytes: bcrypt would cut it');
assert.equal(passwordStrength('short'), 0);
assert.ok(passwordStrength('Correct-Horse-Battery-9') > passwordStrength('aaaaaaaaaaaa'));

/* ---- username ideas are always valid, distinct and deterministic for a fixed rng ---- */
let seed = 1;
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (const set of [[], ['ai'], ['security', 'music', 'people'], [...INTEREST_IDS]]) {
  const names = suggestUsernames(set, rng, 3);
  assert.equal(names.length, 3);
  assert.equal(new Set(names).size, 3, 'distinct');
  for (const n of names) assert.ok(USERNAME_RE.test(n) && n === n.toLowerCase(), `valid idea: ${n}`);
}
seed = 7; const a = suggestUsernames(['ai'], rng); seed = 7; const b = suggestUsernames(['ai'], rng);
assert.deepEqual(a, b);
assert.equal(suggestUsernames(['ai'], () => 0.5, 3).length, 1, 'a constant rng cannot loop forever; it just gives fewer ideas');

/* ---- what is stored: round trip, and garbage in storage is cleaned ---- */
const s = mem();
assert.equal(loadWelcome(s), null);
assert.equal(hasSeenWelcome(s), false);
saveWelcome({ interests: ['ai', 'music'], level: 'some', vibe: 'calm', companion: 'jolt' }, s);
assert.deepEqual(loadWelcome(s), { interests: ['ai', 'music'], level: 'some', vibe: 'calm', companion: 'jolt' });
markWelcomeSeen(s);
assert.equal(hasSeenWelcome(s), true);
assert.deepEqual(sanitizeProfile({ interests: ['ai', 'ai', 'hax', 5, '<img>'], level: 'god', vibe: 'loud', companion: 'x' }), { interests: ['ai'], level: null, vibe: 'full', companion: 'embo' });
for (const junk of [null, undefined, 'x', 7, true]) assert.equal(sanitizeProfile(junk), null, `not a profile: ${junk}`);
assert.equal(sanitizeProfile('x'), null);
s.setItem('iw.welcome.v1', '{not json');
assert.equal(loadWelcome(s), null, 'broken JSON is ignored, not thrown');

/* ---- secrets never reach storage ---- */
const t = mem();
saveWelcome({ interests: [], level: null, vibe: 'full', companion: 'none', username: 'bob', email: 'b@x.io', password: 'hunter2hunter2' }, t);
const stored = JSON.stringify([...t.m.values()]);
for (const secret of ['bob', 'b@x.io', 'hunter2']) assert.ok(!stored.includes(secret), `not stored: ${secret}`);

/* ---- blocked storage never throws ---- */
const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
assert.equal(loadWelcome(broken), null);
assert.equal(hasSeenWelcome(broken), false);
saveWelcome({ interests: [], level: null, vibe: 'full', companion: 'embo' }, broken);
markWelcomeSeen(broken);

console.log('onboarding tests passed');
