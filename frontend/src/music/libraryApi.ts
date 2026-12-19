import { API_URL } from '../components/authApi';
import { getToken } from '../session';

/** A song on the server that everybody signed in can see. */
export interface LibSong {
  id: string;
  title: string;
  artist: string;
  owner: string;
  dur_ms: number;
  mine: boolean;
  /** Signed link to the cover picture, when the song has one. */
  cover?: string;
}

async function call<T>(path: string, form?: Record<string, string>): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    method: form ? 'POST' : 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: form ? new URLSearchParams(form) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const libraryList = async (): Promise<LibSong[]> => (await call<{ songs: LibSong[] }>('/api/library')).songs ?? [];

/** A signed link for the audio element. It lasts hours, so the player asks again when it runs out. */
export async function libraryUrl(id: string): Promise<{ url: string; ttl: number }> {
  const r = await call<{ url: string; ttl: number }>(`/api/library/url?id=${encodeURIComponent(id)}`);
  return { url: `${API_URL}${r.url}`, ttl: r.ttl };
}

export const libraryDelete = (id: string) => call<{ ok: boolean }>('/api/library/delete', { id });

/** Upload with the browser's own tag data as title and artist. Fields first, the file last. */
/** Absolute address for the picture of a song (empty when it has none). */
export const coverUrl = (s: LibSong): string => (s.cover ? `${API_URL}${s.cover}` : '');

export function libraryUpload(file: File, title: string, artist: string, cover?: Blob): Promise<LibSong> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('title', title);
    fd.append('artist', artist);
    fd.append('declare', '1');
    if (cover && cover.size <= 2 << 20) fd.append('cover', cover, 'cover'); // before the file: the server reads fields first
    fd.append('file', file, 'song');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}/api/library/upload`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.onerror = () => reject(new Error('The upload failed. Check your connection.'));
    xhr.onload = () => {
      let data: Partial<LibSong> & { error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText) as typeof data;
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.id) resolve(data as LibSong);
      else reject(new Error(data.error ?? `Upload failed (${xhr.status})`));
    };
    xhr.send(fd);
  });
}
