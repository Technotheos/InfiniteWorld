/**
 * The route table, and everything about a URL that must be decided in ONE place:
 * what a path means, which parts of it are credentials, and which paths may be used
 * as a post-login destination.
 *
 * This file has no React in it on purpose, so scripts/router-test.mjs can run it under plain Node.
 *
 *   /                      Home
 *   /login  /signup        sign in / create an account
 *   /r/:code               a game room            (the code is a credential)
 *   /studio                Starship Studio lobby
 *   /studio/:code          a studio session       (the code is a credential)
 *   /u/:username           a profile
 *   /lab/chain             Chain Security Lab
 *   /lab/ai                AI Lab
 *   /lab/teardown          The Teardown Bay (reverse engineering lab)
 *   /lab/trace             Trace Lab (case map)
 *   /lab/trace/:case       one Trace Lab case
 *   /chat/:room            the live chat that goes with a lab
 *   /invite/:token         a single-use invitation (the token is a credential)
 *   /song/:id              one song from the shared library
 *   /settings  /admin
 */

/** Room and studio codes: 4-12 of A-Z 0-9 (the server makes private ones 10 long). */
export const CODE_RE = /^[A-Z0-9]{4,12}$/;
/** Invite tokens are base64url, 24 random bytes = 32 characters. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
export const USERNAME_RE = /^[a-z0-9_.-]{3,32}$/;
export const CASE_RE = /^[a-z0-9-]{1,40}$/;
export const SONG_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** The only chat rooms a URL may open. Anything else is a 404, never a socket. */
export const CHAT_ROOMS = ['ai-deep-dive', 'zeroday-websec', 'trace-forensics'] as const;
export type ChatRoom = (typeof CHAT_ROOMS)[number];

export type Route =
  | { name: 'home' }
  | { name: 'login' }
  | { name: 'signup' }
  | { name: 'game'; code: string }
  | { name: 'studio'; code: string | null }
  | { name: 'profile'; username: string }
  | { name: 'lab-chain' }
  | { name: 'lab-ai' }
  | { name: 'lab-teardown' }
  | { name: 'lab-trace'; caseId: string | null }
  | { name: 'chat'; room: ChatRoom }
  | { name: 'invite'; token: string }
  | { name: 'song'; id: string }
  | { name: 'settings' }
  | { name: 'admin' }
  | { name: 'notfound' };

export type RouteName = Route['name'];

/** Builders. Every path the app navigates to is made here, so there is one spelling of each. */
export const paths = {
  home: () => '/',
  login: () => '/login',
  signup: () => '/signup',
  game: (code: string) => `/r/${encodeURIComponent(code.toUpperCase())}`,
  studio: (code?: string | null) => (code ? `/studio/${encodeURIComponent(code.toUpperCase())}` : '/studio'),
  profile: (username: string) => `/u/${encodeURIComponent(username.toLowerCase())}`,
  labChain: () => '/lab/chain',
  labAi: () => '/lab/ai',
  labTeardown: () => '/lab/teardown',
  labTrace: (caseId?: string | null) => (caseId ? `/lab/trace/${encodeURIComponent(caseId)}` : '/lab/trace'),
  chat: (room: ChatRoom) => `/chat/${room}`,
  invite: (token: string) => `/invite/${encodeURIComponent(token)}`,
  song: (id: string) => `/song/${encodeURIComponent(id)}`,
  settings: () => '/settings',
  admin: () => '/admin',
};

/** Strips a trailing slash (but keeps "/"). */
function trimSlash(p: string): string {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/** Turns a pathname into a Route. Anything malformed or unknown is `notfound`; nothing here throws. */
export function matchRoute(pathname: string): Route {
  const p = trimSlash(pathname);
  const seg = p.split('/').slice(1); // "/a/b" -> ["a", "b"]
  const [a, b, c] = seg;
  const n = seg.length;

  if (p === '/') return { name: 'home' };
  if (n === 1 && a === 'login') return { name: 'login' };
  if (n === 1 && a === 'signup') return { name: 'signup' };
  if (n === 1 && a === 'settings') return { name: 'settings' };
  if (n === 1 && a === 'admin') return { name: 'admin' };

  if (n === 2 && a === 'r' && b) {
    const code = b.toUpperCase();
    return CODE_RE.test(code) ? { name: 'game', code } : { name: 'notfound' };
  }
  if (a === 'studio') {
    if (n === 1) return { name: 'studio', code: null };
    if (n === 2 && b) {
      const code = b.toUpperCase();
      return CODE_RE.test(code) ? { name: 'studio', code } : { name: 'notfound' };
    }
  }
  if (n === 2 && a === 'u' && b) {
    const username = b.toLowerCase();
    return USERNAME_RE.test(username) ? { name: 'profile', username } : { name: 'notfound' };
  }
  if (a === 'lab') {
    if (n === 2 && b === 'chain') return { name: 'lab-chain' };
    if (n === 2 && b === 'ai') return { name: 'lab-ai' };
    if (n === 2 && b === 'teardown') return { name: 'lab-teardown' };
    if (n === 2 && b === 'trace') return { name: 'lab-trace', caseId: null };
    if (n === 3 && b === 'trace' && c) return CASE_RE.test(c) ? { name: 'lab-trace', caseId: c } : { name: 'notfound' };
  }
  if (n === 2 && a === 'chat' && b) {
    return (CHAT_ROOMS as readonly string[]).includes(b) ? { name: 'chat', room: b as ChatRoom } : { name: 'notfound' };
  }
  if (n === 2 && a === 'invite' && b) return TOKEN_RE.test(b) ? { name: 'invite', token: b } : { name: 'notfound' };
  if (n === 2 && a === 'song' && b) return SONG_RE.test(b) ? { name: 'song', id: b } : { name: 'notfound' };
  return { name: 'notfound' };
}

/** The canonical path for a route (so /r/abcde is rewritten to /r/ABCDE). */
export function canonicalPath(r: Route): string | null {
  switch (r.name) {
    case 'home': return paths.home();
    case 'login': return paths.login();
    case 'signup': return paths.signup();
    case 'game': return paths.game(r.code);
    case 'studio': return paths.studio(r.code);
    case 'profile': return paths.profile(r.username);
    case 'lab-chain': return paths.labChain();
    case 'lab-ai': return paths.labAi();
    case 'lab-teardown': return paths.labTeardown();
    case 'lab-trace': return paths.labTrace(r.caseId);
    case 'chat': return paths.chat(r.room);
    case 'invite': return paths.invite(r.token);
    case 'song': return paths.song(r.id);
    case 'settings': return paths.settings();
    case 'admin': return paths.admin();
    default: return null;
  }
}

/** True for the pages that carry a credential in the path. Those must never be copied into a query string, a log line or a title. */
export function isCredentialRoute(r: Route): boolean {
  return r.name === 'invite' || r.name === 'game' || (r.name === 'studio' && r.code !== null);
}

/** Pages a signed-out visitor may see. Everything else asks you to sign in first. */
export function isPublicRoute(r: Route): boolean {
  return r.name === 'login' || r.name === 'signup' || r.name === 'notfound';
}

const FRAGMENT_RE = /^#[A-Za-z0-9_-]{1,64}$/;

/**
 * Open-redirect guard. Takes anything (a `?next=` value, a stored path) and returns a safe in-app
 * destination or null. Only a same-origin, relative path to a route that EXISTS is accepted:
 *
 *   "/u/alice"              ok
 *   "/u/alice#top"          ok (a plain #anchor)
 *   "//evil.com", "/\\evil.com", "https://evil.com", "javascript:..."   rejected
 *   "/login", "/signup"     rejected (they would loop)
 *   "/unknown"              rejected (not a route)
 *
 * The query string is dropped: no page of this app reads one, and queries are where secrets leak.
 */
export function safeRedirectPath(raw: unknown, origin: string = typeof location === 'undefined' ? 'http://localhost' : location.origin): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 300) return null;
  if (raw[0] !== '/' || raw[1] === '/' || raw[1] === '\\') return null; // must be relative, never protocol-relative
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null; // browsers treat "\" like "/" and strip tabs and newlines
  let u: URL;
  try {
    u = new URL(raw, origin);
  } catch {
    return null;
  }
  if (u.origin !== new URL(origin).origin) return null;
  const route = matchRoute(u.pathname);
  if (route.name === 'notfound' || route.name === 'login' || route.name === 'signup') return null;
  const path = canonicalPath(route);
  if (!path) return null;
  return FRAGMENT_RE.test(u.hash) ? path + u.hash : path;
}
