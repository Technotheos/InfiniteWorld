import { isCredentialRoute, matchRoute, safeRedirectPath } from './routes';

/**
 * "Where was this person going?" kept across the sign-in screen.
 *
 * It lives in MEMORY only. A room code or an invite token is a credential; writing it to
 * localStorage or into a `?next=` query would leave it in storage, history and server logs.
 * (If the tab is reloaded the browser URL still holds the path, so nothing is lost.)
 */
let pending: string | null = null;

/** Remember a destination. Anything that is not a safe same-origin app path is ignored. */
export function rememberIntent(path: string): void {
  pending = safeRedirectPath(path);
}

/** Returns the remembered destination once, then forgets it. Re-validated on the way out. */
export function takeIntent(): string | null {
  const p = pending;
  pending = null;
  return p ? safeRedirectPath(p) : null;
}

export function clearIntent(): void {
  pending = null;
}

/**
 * The `?next=` a sign-in link may carry. Only for ordinary pages: a credential path is never
 * placed in a query string, so for those this returns null and the memory copy is used instead.
 */
export function nextParamFor(path: string): string | null {
  const safe = safeRedirectPath(path);
  if (!safe) return null;
  return isCredentialRoute(matchRoute(safe.split('#')[0]!)) ? null : safe;
}

/** Reads `?next=` from a search string, through the same guard. */
export function readNextParam(search: string): string | null {
  return safeRedirectPath(new URLSearchParams(search).get('next'));
}
