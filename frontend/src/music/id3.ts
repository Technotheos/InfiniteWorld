/**
 * A small ID3v2 reader (MP3 tags, versions 2.2, 2.3 and 2.4): title, artist and the embedded cover picture.
 * It only reads the tag at the start of the file, never the whole song, and never leaves this device.
 * Files without tags (or in other formats) simply return nothing and the player shows its gold-violet disc.
 */

export interface Tags {
  title?: string;
  artist?: string;
  cover?: Blob;
}

const MAX_TAG = 16 * 1024 * 1024;

const syncsafe = (b: Uint8Array, i: number) => ((b[i]! & 0x7f) << 21) | ((b[i + 1]! & 0x7f) << 14) | ((b[i + 2]! & 0x7f) << 7) | (b[i + 3]! & 0x7f);
const u32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const latin1 = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

function decode(b: Uint8Array, enc: number): string {
  try {
    let label = 'iso-8859-1';
    let data = b;
    if (enc === 1) {
      if (b[0] === 0xff && b[1] === 0xfe) { label = 'utf-16le'; data = b.subarray(2); }
      else if (b[0] === 0xfe && b[1] === 0xff) { label = 'utf-16be'; data = b.subarray(2); }
      else label = 'utf-16le';
    } else if (enc === 2) label = 'utf-16be';
    else if (enc === 3) label = 'utf-8';
    return new TextDecoder(label).decode(data).split('\0')[0]!.trim();
  } catch {
    return '';
  }
}

function textFrame(body: Uint8Array): string {
  return body.length > 1 ? decode(body.subarray(1), body[0]!) : '';
}

function pictureFrame(body: Uint8Array, v22: boolean): Blob | undefined {
  const enc = body[0]!;
  let i = 1;
  if (v22) i = 4; // 3-letter image format
  else {
    while (i < body.length && body[i] !== 0) i++;
    i++; // MIME type, null-terminated
  }
  i++; // picture type
  if (enc === 1 || enc === 2) {
    while (i + 1 < body.length && !(body[i] === 0 && body[i + 1] === 0)) i += 2;
    i += 2; // description, UTF-16
  } else {
    while (i < body.length && body[i] !== 0) i++;
    i++; // description, single byte
  }
  const data = body.slice(i);
  if (data.length < 8) return undefined;
  const type = data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' : data[0] === 0x89 && data[1] === 0x50 ? 'image/png' : data[0] === 0x47 ? 'image/gif' : data[0] === 0x52 ? 'image/webp' : '';
  return type ? new Blob([data], { type }) : undefined; // only real pictures
}

export async function readTags(file: File): Promise<Tags> {
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return {}; // no "ID3"
    const ver = head[3]!;
    if (ver < 2 || ver > 4) return {};
    const flags = head[5]!;
    const size = Math.min(syncsafe(head, 6), MAX_TAG);
    const buf = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer());

    let p = 0;
    if (ver >= 3 && flags & 0x40) p = ver === 4 ? syncsafe(buf, 0) : u32(buf, 0) + 4; // skip the extended header

    const idLen = ver === 2 ? 3 : 4;
    const hdr = ver === 2 ? 6 : 10;
    const out: Tags = {};
    while (p + hdr <= buf.length && buf[p] !== 0) {
      const id = latin1(buf, p, p + idLen);
      const len = ver === 2 ? (buf[p + 3]! << 16) | (buf[p + 4]! << 8) | buf[p + 5]! : ver === 4 ? syncsafe(buf, p + 4) : u32(buf, p + 4);
      const start = p + hdr;
      const end = start + len;
      if (len <= 0 || end > buf.length) break;
      const body = buf.subarray(start, end);
      if (id === 'TIT2' || id === 'TT2') out.title = textFrame(body);
      else if (id === 'TPE1' || id === 'TP1') out.artist = textFrame(body);
      else if ((id === 'APIC' || id === 'PIC') && !out.cover) out.cover = pictureFrame(body, ver === 2);
      p = end;
    }
    return out;
  } catch {
    return {};
  }
}
