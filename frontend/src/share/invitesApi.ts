import { API_URL, readError } from '../components/authApi';
import { getToken } from '../session';

export type InviteKind = 'game' | 'studio';

async function post<T>(path: string, form: Record<string, string>): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: new URLSearchParams(form),
  });
  if (!res.ok) throw new Error(await readError(res, 'That did not work. Please try again.'));
  return (await res.json()) as T;
}

/** Makes a single-use invite for a private room you are allowed to invite people to. Returns its token. */
export async function createInvite(kind: InviteKind, code: string): Promise<{ token: string; expiresIn: number }> {
  const r = await post<{ token: string; expires_in: number }>('/api/invites', { kind, code });
  return { token: r.token, expiresIn: r.expires_in };
}

export interface Redeemed {
  kind: InviteKind;
  code: string;
}

// React StrictMode runs effects twice in development. A single-use token must be spent ONCE, so the
// first call is shared by every caller for the same token.
const spent = new Map<string, Promise<Redeemed>>();

/** Spends an invite token. The server checks it again: it is unused, unexpired and you may enter. */
export function redeemInvite(token: string): Promise<Redeemed> {
  let p = spent.get(token);
  if (!p) {
    p = post<Redeemed>('/api/invites/redeem', { token });
    spent.set(token, p);
    p.catch(() => undefined);
    window.setTimeout(() => spent.delete(token), 30_000);
  }
  return p;
}
