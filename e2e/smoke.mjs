// End-to-end smoke test of one critical path against a real server and a real PostgreSQL:
// sign up -> log in -> WebSocket chat + lab progress -> restart the server -> both are still there.
//
//   DATABASE_URL=postgres://...  SERVER_BIN=/path/to/server  node e2e/smoke.mjs
//
// The database needs the migrations applied. Node 22+ (built-in fetch and WebSocket). No packages.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const { DATABASE_URL, SERVER_BIN } = process.env;
if (!DATABASE_URL || !SERVER_BIN) {
  console.error('set DATABASE_URL and SERVER_BIN');
  process.exit(2);
}
const port = 18000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
const data = mkdtempSync(join(tmpdir(), 'iw-e2e-'));
const backendDir = resolve(fileURLToPath(new URL('../backend', import.meta.url))); // the server reads maps from here
let server;
let log = '';

async function start() {
  server = spawn(resolve(SERVER_BIN), [], {
    cwd: backendDir,
    env: {
      PATH: process.env.PATH,
      DATABASE_URL,
      ADDR: `127.0.0.1:${port}`,
      JWT_SECRET: randomBytes(36).toString('base64'),
      ALLOWED_ORIGINS: 'http://localhost:5173',
      STUDIO_DATA_DIR: data,
      STUDIO_AV: 'off',
    },
  });
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) break;
    try {
      await fetch(`${base}/api/me`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('the server did not start');
}

async function stop() {
  if (!server || server.exitCode !== null) return;
  const gone = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM'); // a clean shutdown saves what is still queued
  await gone;
}

async function call(path, { token, form, json } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  let body;
  if (form) body = new URLSearchParams(form);
  if (json) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  }
  const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body });
  const out = await res.json().catch(() => ({}));
  assert.ok(res.ok, `${path} -> ${res.status} ${JSON.stringify(out)}`);
  return out;
}

async function account(name) {
  const password = 'e2e-' + randomBytes(12).toString('hex');
  await call('/api/signup', { form: { username: name, password } });
  return { name, password };
}
const login = async (u) => (await call('/api/login', { form: { username: u.name, password: u.password } })).token;

function socket(room, token) {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?room_id=${room}`, ['bearer', token]);
    ws.onopen = () => ok(ws);
    ws.onerror = () => fail(new Error('WebSocket failed to open'));
  });
}

try {
  await start();
  const tag = randomBytes(4).toString('hex');
  const alice = await account(`e2e_a_${tag}`);
  const bob = await account(`e2e_b_${tag}`);
  let token = await login(alice);
  assert.ok(token, 'login returned a token');

  const room = `e2e-${tag}`;
  const a = await socket(room, token);
  const b = await socket(room, await login(bob));
  const got = new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error('the other player never got the message')), 5000);
    b.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.action === 'chat') {
        clearTimeout(t);
        ok(m);
      }
    };
  });
  a.send(JSON.stringify({ action: 'chat', content: 'evidence bagged' }));
  const relayed = await got;
  assert.equal(relayed.sender, alice.name, 'the server names the sender, not the client');
  a.close();
  b.close();

  const progress = JSON.stringify({ wormhole: 125 });
  await call('/api/me/labs', { token, json: { items: { 'iw.missions.v1': progress } } });

  await stop(); // nothing in memory survives this
  await start();
  token = await login(alice); // the account is in the database

  const history = await call(`/api/chat/history?room_id=${room}`, { token });
  assert.ok(JSON.stringify(history).includes('evidence bagged'), 'the chat line was not persisted');
  const labs = await call('/api/me/labs', { token });
  assert.equal(labs.items['iw.missions.v1'], progress, 'lab progress was not persisted');
  console.log('e2e smoke: ok');
} catch (err) {
  console.error(err);
  console.error('--- server log ---\n' + log.slice(-4000));
  process.exitCode = 1;
} finally {
  await stop();
  rmSync(data, { recursive: true, force: true });
}
