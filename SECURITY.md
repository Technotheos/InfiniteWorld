# Security

How InfiniteWorld secures accounts, sessions, WebSockets and uploads, how to configure it, and what is **not**
covered yet. This is one document: the original authentication notes and the later sessions, IAM and hardening work
have been merged, so every section describes the current behaviour.

Relevant files: `auth.go`, `sessions.go`, `iam.go`, `admin.go`, `audit.go`, `netsec.go`, `safefetch.go`, `textsafe.go`,
`store_iam.go`, `ws.go`, `chat.go`, `store_chat.go`, `links.go`, `share.go`, `main.go`, `db/migrations/000003_*`, `frontend/src/session.ts`, `frontend/vite.config.ts`,
`frontend/scripts/security-check.mjs`. Studio uploads are covered in [docs/STUDIO.md](docs/STUDIO.md#upload-and-content-security).

---

## Configuration

All secrets and deployment settings come from environment variables. **Nothing sensitive is stored in the source
code.** The complete list of settings is in the [README](README.md#configuration-reference); these are the ones that
matter for security.

| Variable | Default | Description |
|---|---|---|
| `JWT_SECRET` | none (required) | HMAC signing key, at least 32 characters. The server refuses to start without it. Generate one with `openssl rand -base64 48` and keep it stable, or every user is logged out. |
| `ALLOWED_ORIGINS` | empty | Comma-separated web origins allowed to call the API, used for CORS, the CSRF origin check and the WebSocket origin check. Entries must be `scheme://host[:port]`: no wildcards, no `null`, no paths or credentials. `https://` only, except `localhost` and private-network addresses. |
| `COOKIE_SECURE` | `true` | `false` only to test over plain http on a LAN address (see [Pitfalls](#pitfalls)). Never in production. |
| `ADMIN_ALLOWED_CIDRS` | `127.0.0.1/32,::1/128` | IPs or ranges that may reach `/api/admin/*`. Anyone else gets a plain 404. |
| `TRUSTED_PROXIES` | empty | Reverse proxies whose `X-Forwarded-For` is believed. **Required behind nginx, Caddy or Cloudflare**, otherwise every visitor shares the proxy's IP, which breaks rate limits and the admin allowlist. |
| `OUTBOUND_ALLOWED_HOSTS` | empty | Hosts server code may fetch (the SSRF guard). Empty means no outbound fetches at all. |
| `CHAT_RETENTION_DAYS` | `90` | How long saved chat lines are kept (1 to 3650). Older rows are purged every 6 hours. |
| `PUBLIC_APP_URL` | unset | Public site address for absolute link-preview URLs (see [Deep links](#deep-links-room-codes-and-invitations)). |
| `ADDR` | `:8080` | Listen address. |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | unset | If both are set the server serves HTTPS and WSS itself. Otherwise run it behind a TLS-terminating reverse proxy. |
| `VITE_API_URL`, `VITE_WS_URL` | `http://localhost:8080`, derived | Build time. The production build's CSP allows exactly these hosts. |

A malformed `ALLOWED_ORIGINS`, `TRUSTED_PROXIES` or `ADMIN_ALLOWED_CIDRS` stops the server from starting rather than
silently widening access.

---

## Authentication (REST)

| Endpoint | Method | Body (form-encoded) |
|---|---|---|
| `/api/signup` | POST | `username`, `password`, `email` (optional) |
| `/api/login` | POST | `username`, `password` |

A successful login returns `{ "token": "<jwt>", "username": "alice", "expires_in": 900 }` **and** sets the `iw_rt`
refresh cookie (see [Sessions](#sessions)). Errors are returned as `{"error": "message"}`.

### Rules

- **Username:** 3 to 32 characters, `a-z 0-9 _ . -` (lower-cased and trimmed).
- **Password:** 12 to 72 bytes (72 is bcrypt's hard limit).
- **Email:** optional, validated, at most 254 characters.
- Credentials are read from the **request body only**, never the URL query string.

### Protections

- **Password hashing:** bcrypt, cost 12. Hashing happens outside the user-store lock, so slow hashes cannot block
  other requests.
- **User enumeration:** login always runs a bcrypt comparison (against a dummy hash for unknown users) and returns
  one generic error, so neither the message nor the response time reveals whether a username exists.
- **Brute force:**
  - Per-IP rate limit: 30 requests per minute for login, signup and refresh. Requests that already carry a valid
    login get a separate budget of 300 per minute, so people sharing an address are not locked out.
  - Lockout is per **username and IP**: 5 failed logins lock that pair for 15 minutes (tracked for unknown usernames
    too), so a stranger cannot lock you out. A higher per-username ceiling (30 failures) still stops distributed guessing.
- **Request limits:** bodies are capped at 8 KB.
- **IDs:** user IDs are random 128-bit values, not the username.
- **Responses:** built with `encoding/json` (no string concatenation), plus `Cache-Control: no-store`,
  `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, a restrictive CSP and HSTS.
- **Client IP:** taken from the TCP connection, not from `X-Forwarded-For` (which clients can spoof). If
  `TRUSTED_PROXIES` is set, the header is believed **only** when the direct peer is on that list.
- **Every protected route** (`AuthMiddleware`) checks that the user still exists (cached for 30 s), is not disabled,
  is the same account (`sub`), and that the token predates no "log out everywhere" (`tv`). Account state (role,
  disabled, token version) is cached for up to 5 seconds, so a console change can take that long to show up. If the
  database errors, these checks fail closed.

---

## JWT

- Algorithm: **HS256 only**. Tokens using any other algorithm (including `none`) are rejected.
- Required and validated claims: `exp`, `iss`, `aud`. Also issued: `sub` (user ID), `iat`, `nbf`, `jti`, and `tv`
  (token version).
- Lifetime: **15 minutes** (`tokenTTL` in `auth.go`), with 30 seconds of clock leeway.
- Tokens are bound to the user's ID. A renamed username that someone else registers cannot be used with the old
  owner's token.

---

## Sessions

| | Access token | Refresh token |
|---|---|---|
| Form | JWT, 15 minutes | 256-bit random value |
| Stored by the app | In memory only (never `localStorage`) | HttpOnly cookie `iw_rt`, `Secure`, `SameSite=Strict`, `Path=/api/auth` |
| Readable by JavaScript | Only inside the app's own code | **Never** |
| Stored on the server | Nothing | SHA-256 hash only |

- **Stay signed in:** on page load the app calls `POST /api/auth/refresh`; the browser sends the cookie and gets a
  fresh access token. The app renews again a minute before each expiry.
- **Rotation and reuse detection:** every refresh replaces the refresh token. If an already-used token is presented
  again later (stolen or replayed), the **whole chain is revoked** and the event is audited (`auth.refresh_reuse`).
  Two tabs refreshing within 10 seconds are treated as a race (HTTP 409, the app retries), not an attack.
- **Lifetimes:** 14 days per refresh token, with an absolute cap of 60 days per chain however often it is used.
- **Log out everywhere, password change, disable:** these bump `users.token_version` and revoke every refresh token.
  Outstanding access tokens stop working **immediately**, not after 15 minutes. A password change then signs the
  current device back in.
- **CSRF:** the cookie endpoints (`/api/auth/refresh`, `/logout`) require a known `Origin` header, the cookie is
  `SameSite=Strict`, and CORS credentials are only offered to allowed origins.
- **Devices:** Settings lists signed-in devices and can sign any of them out.

Endpoints: `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/logout-all`,
`GET /api/auth/sessions`, `POST /api/auth/sessions/revoke`.

---

## WebSockets

InfiniteWorld has four sockets. They share the same rules for authentication, origin and lifetime, and differ in
their limits.

| Socket | Used for | Authentication | Frame limit | Rate limit |
|---|---|---|---|---|
| `/ws?room_id=...` | Chat rooms and direct messages | JWT subprotocol | 4 KB | 5 messages per second, burst 10, then the connection is closed |
| `/ws/game` | [Game rooms](docs/ROOMS.md) | JWT subprotocol | 16 KB | 12 actions per second, burst 24; 2 signalling messages per second |
| `/ws/studio` | [Starship Studio](docs/STUDIO.md) | A 45-second, single-use, room-scoped ticket as the subprotocol (never the login token) | 16 KB | Per-message-type buckets |
| `/ws/lobby` | Friends' presence, DM notices, player counts | JWT subprotocol | n/a | Its own bucket |

### Connecting

Tokens are **not accepted in the URL** (`?token=...`), because URLs are written to server, proxy and browser logs.
In a browser, send the token as a subprotocol:

```js
const ws = new WebSocket(`wss://host/ws?room_id=${room}`, ["bearer", token]);
```

Non-browser clients can send `Authorization: Bearer <token>` instead.

### Protections (all sockets)

- **Origin check:** browser connections must come from `ALLOWED_ORIGINS` (this prevents cross-site WebSocket
  hijacking). Clients that send no `Origin` header (CLI, mobile) are allowed but still need a valid JWT.
- **Token lifetime and renewal:** a socket closes when the token that authorised it expires, unless the client renews
  it in-band. When the session renews, the app sends `{"type":"reauth","payload":"<token>"}` (game, studio, lobby)
  or `{"action":"reauth","content":"<token>"}` (chat) over the open socket. The new token gets full validation and
  **must belong to the same account**, otherwise the server closes the socket with 1008.
- **Spoofing:** `sender` and `room_id` are always set by the server, never trusted from client messages.
- **Slow clients:** a client that cannot keep up is disconnected rather than stalling the room.
- **Liveness:** ping and pong heartbeats with read and write deadlines, so dead connections are dropped.

### Chat socket details

- Room IDs must match `^[A-Za-z0-9_-]{1,64}$`; `action` is at most 32 characters; chat content is at most 1000
  characters and is sanitised server-side before being relayed.
- Connection limits: 60 connection attempts per minute per IP, 5 connections per user, 100 clients per room, 1000
  rooms in total. Empty rooms are deleted.

### HTTP server

`main.go` uses `http.Server` with header, read, write and idle timeouts (slowloris protection), a 16 KB header limit
and graceful shutdown. These timeouts stop applying after a connection is upgraded to a WebSocket, and each socket
then manages its own deadlines.

---

## Roles and permissions (IAM)

| Role | Permissions |
|---|---|
| `user` | none (normal app use) |
| `moderator` | `users.read`, `users.disable`, `sessions.revoke` |
| `admin` | all of the above plus `users.role.set`, `audit.read` |

Handlers check **permissions**, not role names, so adding a role is a one-line change.

Rules enforced on every admin action:

1. Nobody can act on their own account (no self-promotion, no self-lockout).
2. You can only act on accounts of a strictly lower rank. Moderators cannot touch moderators or admins, and admins
   cannot touch other admins through the API.
3. **The admin role is granted and removed only from the server console**, never through HTTP, so a stolen admin
   session cannot create more admins:

```bash
cd backend
set -a; . ../.env; set +a        # same environment as the server: database and JWT_SECRET
go run . promote <username>     # make an admin (use this once to bootstrap)
go run . demote  <username>     # refuses to remove the last active admin
```

**Admin API.** Every route needs a valid token, the permission below, **and** an IP on `ADMIN_ALLOWED_CIDRS`.

| Route | Permission |
|---|---|
| `GET /api/admin/users?q=&after=&limit=` | `users.read` |
| `POST /api/admin/users/role` (`user` or `moderator` only) | `users.role.set` |
| `POST /api/admin/users/disable`, `/enable` | `users.disable` |
| `POST /api/admin/users/revoke` | `sessions.revoke` |
| `GET /api/admin/audit?action=&user=&before=` | `audit.read` |
| `GET /api/admin/studio/reports`, `POST /api/admin/studio/takedown` | `users.disable` |

Disabling an account revokes its sessions immediately, and the account is refused at login. The Admin console lives
in Settings and is shown only to staff.

---

## Audit log

An append-only table, `audit_log`. A database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE`, so even application
code cannot rewrite history.

**Recorded:** sign-ups, sign-ins (success and failure, lockouts), sign-outs, logout-all, device sign-outs,
refresh-token reuse, password and username changes, failed password confirmations, every admin action, every denied
admin attempt (wrong role or wrong network), and console promote and demote. Each event has actor, target, IP, user
agent and a small JSON detail.

**Never recorded:** passwords, tokens, or text typed into the username box on a failed login (stored as `(invalid)`,
so a mistyped password cannot leak into the log).

---

## Origins, CORS and CSRF

- Every state-changing request that names an unlisted `Origin` is refused (403), in addition to CORS. A request whose
  host is the API's own host is treated as same-origin, so serving the app and API from one domain works without
  listing it.
- `Vary: Origin` is always sent. Credentials are only offered to listed origins. Preflights from other origins get 403.
  `Access-Control-Allow-Origin: *` is never used.
- Admin routes add the IP allowlist (`ADMIN_ALLOWED_CIDRS`) and answer outsiders with a 404.

---

## SSRF

Nothing in the server fetches user-supplied URLs today (avatars are uploaded bytes, not links), so there is no live
hole. `safefetch.go` exists so the first feature that needs one (link previews, avatar-by-URL, webhooks) cannot open
one. **All such fetches must go through it**:

```go
res, err := outboundFetcher().Get(ctx, userSuppliedURL)
```

All layers must pass: host on `OUTBOUND_ALLOWED_HOSTS` (deny by default); `https` and port 443 only; no credentials,
no IP-literal hosts, no look-alike Unicode hosts; and the connection is checked **after DNS resolves** against
loopback, private, link-local (including the cloud metadata address `169.254.169.254`), CGNAT, multicast,
IPv4-mapped IPv6, NAT64 and 6to4 ranges (which defeats DNS rebinding). Redirects are limited to 3 and each hop is
re-validated, environment proxies are ignored, and responses are capped at 1 MiB and 5 seconds.

---

## XSS, injection and uploads

- **No raw HTML.** React escapes everything it renders, and there is **no** `dangerouslySetInnerHTML`, `innerHTML`,
  `eval` or `document.write`. `frontend/scripts/security-check.mjs` exits with an error if any of them (or a token in
  storage, a token in a URL, or token logging) appears in `src/`. Run it by hand or wire it into CI.
- **Content-Security-Policy** is injected into the production build: `script-src 'self'` (no inline or third-party
  scripts), `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, and `connect-src` and `img-src` limited to
  your API. The studio adds only `media-src blob:` (and the API origin, so the shared song library can stream) and `worker-src blob:`. Scripts from anywhere else, and inline
  script injection, are blocked by the browser.
- **Welcome tour:** it reuses `/api/signup` and `/api/login`, so every server rule and rate limit is unchanged. It keeps the
  session token in memory only, and the only things it writes to `localStorage` are non-secret choices (interests, motion
  style, companion). `onboarding-test.mjs` checks that a username, email or password never reaches storage.
- **Tokens:** the access token is not in `localStorage`, and the long-lived cookie is HttpOnly, so an XSS bug cannot
  steal a lasting credential.
- **User-visible text** (bios, chat, admin reasons) has control characters, bidi overrides (Trojan Source), zero-width
  characters and line separators removed or rejected (`textsafe.go`).
- **Avatars** are decoded and re-encoded server-side (this drops metadata and any appended payload), and are served
  with `nosniff` and a locked-down CSP.
- **Studio audio** is re-encoded in a network-less sandbox with magic-byte checks, optional antivirus, signed
  short-lived URLs and a quarantine path. Details in [docs/STUDIO.md](docs/STUDIO.md#upload-and-content-security).
- **SQL injection:** every query passes user input as `$1`, `$2` parameters. `TestNoSQLBuiltFromStrings` parses the Go
  source and fails if SQL text is not a string literal, or is built with `fmt.Sprintf` or `+`. Search uses
  `starts_with()`, so `%` and `_` in a query are literal. Fields are also validated by allowlist regexes before
  reaching the database, and the schema has `CHECK` constraints (role values, lengths).

---

## Deployment checklist

1. **Serve over HTTPS.** Run behind a TLS reverse proxy or set `TLS_CERT_FILE` and `TLS_KEY_FILE`. Without TLS,
   tokens and passwords are readable on the network.
2. Set `ALLOWED_ORIGINS` to your real `https://` origin(s), and build the frontend with `VITE_API_URL` pointing at the API.
3. Behind a proxy, set `TRUSTED_PROXIES` to its address, and set `ADMIN_ALLOWED_CIDRS` to your own network (or VPN).
4. The build writes `dist/security-headers.conf` (nginx syntax) with the full policy and the headers below; include
   it in your server block. Or, by hand, send these headers from the web server that serves the frontend (a `<meta>` tag cannot set `frame-ancestors`):

   ```caddyfile
   header {
       Strict-Transport-Security "max-age=63072000; includeSubDomains"
       X-Content-Type-Options "nosniff"
       X-Frame-Options "DENY"
       Referrer-Policy "strict-origin-when-cross-origin"
       Permissions-Policy "camera=(self), microphone=(self), geolocation=()"
       Content-Security-Policy "frame-ancestors 'none'"
   }
   ```

   Keep `camera=(self), microphone=(self)`: game-room voice and the studio's booth and recorder need them, and a
   policy of `camera=(), microphone=()` silently disables them.
5. Create your first admin: `go run . promote <username>`.
6. Database: use `sslmode=require` (or `verify-full`) for any non-local database, and give the app a role with only
   `SELECT/INSERT/UPDATE/DELETE` (no DDL, not a superuser). Run migrations with a separate owner role.
7. Studio: install `ffmpeg` and `ffprobe`, ideally ClamAV, set `STUDIO_DATA_DIR` outside any web root, and run the
   server where it has no outbound network if `unshare -rn` is unavailable.
8. Back up the database, and decide how long to keep `audit_log` (the trigger blocks deletes; pruning needs a
   maintenance role that can drop it).

## Pitfalls

- **Phone or LAN testing over plain `http://`:** a `Secure` cookie on a non-localhost http address is silently dropped
  by the browser, so login works but every reload logs you out. For that testing only, set `COOKIE_SECURE=false` and
  `ALLOWED_ORIGINS=http://<your-lan-ip>:5173`. `localhost` works with the default.
- **The app and API must be the same site** (same host or sibling subdomains; ports do not matter) because the cookie
  is `SameSite=Strict`. `localhost` and `127.0.0.1` count as different sites, so use one consistently.
- The development server (`npm run dev`) has no CSP, so it can run hot reload. The CSP applies to `npm run build` and
  `vite preview`.
- Keep `.env` out of version control, out of zip files you share and out of backups you hand to others. It holds your
  database password and `JWT_SECRET`. `.gitignore` already excludes it.

---

## How this is tested

Run these yourself; do not rely on an old result.

```bash
cd backend  && go vet ./... && go test -race ./...                       # 108 test functions in 16 files
cd backend  && TEST_DATABASE_URL='postgres://...' go test ./...          # adds the PostgreSQL tests
cd frontend && node scripts/security-check.mjs && npm run check
```

The Go tests cover sessions and refresh rotation, reuse detection, revocation, the append-only trigger, cross-user
isolation, paging and `LIKE` safety (against a real PostgreSQL when `TEST_DATABASE_URL` is set; otherwise those tests
skip), IAM rules, in-band socket renewal, SSRF, text safety and the SQL guard.

**Record of the original security pass** (a point-in-time result: it ran 76 tests, all passing; the suite has grown
since):

- **Mutation checks:** a deliberately vulnerable query was planted and the SQL guard caught all three patterns, and
  removing the same-account check on socket renewal made its test fail.
- **Real browser, real server, real database** (production build with CSP): login and reload, no token in web storage,
  cookie flags, avatar upload, two devices, password change, console promote, admin disable and audit, disabled-account
  login refusal, chat sockets, logout-everywhere, and **zero CSP violations**.
- **Token expiry:** with a 70-second token, a chat socket and a game socket each stayed on one connection across the
  expiry (chat across two), which proves the in-band renewal.
- Migration `000003` was applied, rolled back and re-applied cleanly.

## Media sandbox

ffmpeg and ffprobe run under bubblewrap: no network, no other processes, no files except the system libraries and the
one input and output of the job. If bubblewrap is missing or cannot start, uploads are refused. Install it with
`apt install bubblewrap`. Hosts that block unprivileged user namespaces (Ubuntu 24.04 AppArmor, many Docker setups)
need that allowed for `bwrap`. `STUDIO_SANDBOX=off` is an explicit, unsafe opt-out for development.

## Reverse proxies

Set `TRUSTED_PROXIES`. The admin API refuses requests carrying proxy headers from any other address, but it cannot
detect a proxy that adds no headers. Make your proxy set `X-Forwarded-For`, or block `/api/admin/` at the proxy.

## Not covered (be aware)

- **Account lockout can be abused.** 30 failed logins from several addresses lock a username for 15 minutes.
- **Open sockets after a rename** keep the old name until their token ends (at most 15 minutes).

- **Single server only.** Rate limits, lockouts and the auth caches live in memory. They reset on restart and would not
  be shared across several instances. Use Redis if you scale out.
- **Revocation versus open sockets:** after "log out everywhere" or a disable, an already-open socket stays up until its
  own token ends (at most 15 minutes), but it cannot renew and every new request is refused at once.
- **No MFA, no email verification, no password reset.** There is no way to recover a forgotten password. Admin role
  changes do not ask for the password again (step-up authentication).
- **CSP uses `'unsafe-inline'` for styles** (Tailwind and animation libraries need it). Scripts are strict.
- **Chat is stored in plain text.** Lab chats and direct messages are saved in PostgreSQL (`chat_messages`) for
  `CHAT_RETENTION_DAYS` and are readable by anyone with database access. A DM can only be read through the API by
  its two participants. There is no end-to-end encryption, and no way yet for a user to delete their own messages.
- **Avatars are public by username** (needed for `<img>` tags).
- **No CI.** No workflow is committed, so `govulncheck`, `npm audit`, the Go tests and `security-check.mjs` are manual.
  The vulnerability databases also need network access.
- **Game-room voice** uses a public STUN server and an optional TURN relay with credentials that are baked into the
  frontend bundle (see [docs/ROOMS.md](docs/ROOMS.md#honest-limits)).
- **No moderation tools in game rooms** (report, mute, kick). Studio has them.
- **No penetration test** by a third party. This is a code review plus automated tests.
## Deep links, room codes and invitations

Every page has a stable URL (`frontend/src/router/routes.ts` is the one table):
`/r/:code`, `/studio/:code`, `/u/:username`, `/lab/trace/:case`, `/invite/:token`, plus `/`, `/lab/chain`,
`/lab/ai`, `/lab/teardown`, `/lab/trace`, `/chat/:room`, `/settings`, `/admin`.

| Rule | Where it is enforced |
| --- | --- |
| Codes and tokens are credentials: high entropy | private room and studio codes are 10 symbols (50 bits); invite tokens are 24 random bytes. `randomCodeN`, `newInviteToken` |
| Rate-limit guessing | `codeGuard` in `backend/links.go`: 20 misses in 10 min locks that address and that account for 10 min. Used by game WS join, studio join and invite redeem |
| Expiry | private game codes stop admitting new people after 30 min (`privateCodeTTL`); invites last 15 min (`inviteTTL`) |
| Invites are single-use | `inviteStore.consume` is atomic; only the SHA-256 of a token is kept in memory; the page replaces `/invite/:token` in history once spent |
| No secrets in URLs | JWTs and WebSocket tickets are never in a path or query (Authorization header, `Sec-WebSocket-Protocol`). Only plain `#anchors`. `?next=` never carries a credential path (`intent.ts`). `Referrer-Policy: no-referrer` |
| Login redirects | the intended path is kept in memory, validated by `safeRedirectPath` (same-origin, relative, a real route, not `/login`); covered by `npm run test:router` |
| A link never grants access | the server re-checks login, account state, privacy, bans and capacity on every join (`HandleWS`, `studioRoom.mayJoinLocked`, invite redeem) |
| Leaving a route | the page unmounts and its socket closes with a clean `1000` close (also on `pagehide`) |
| Sharing | Web Share API with a copy fallback. Private rooms share a single-use invite whose text says nothing about the room |
| Previews | `GET /og/...` returns Open Graph tags. Credential pages and unknown pages get one generic `noindex` card, always HTTP 200, so previews cannot confirm a room or a person exists. Profiles are named only if their owner allows being found by everyone |

### Serving it

The app needs an SPA fallback (every unknown path returns `index.html`), and crawlers should be sent to `/og/`:

```nginx
map $http_user_agent $is_preview_bot {
  default 0;
  ~*(facebookexternalhit|twitterbot|slackbot|discordbot|whatsapp|telegrambot|linkedinbot|embedly|skypeuripreview) 1;
}
location ~ ^/(u|lab|r|studio|invite)(/|$) {
  if ($is_preview_bot) { rewrite ^(.*)$ /og$1 break; proxy_pass http://backend; }
  try_files $uri /index.html;
}
```

Set `PUBLIC_APP_URL=https://your.site` for the backend and `VITE_PUBLIC_URL=https://your.site` when building the frontend, so previews carry absolute `og:url` / `og:image` URLs. Without them previews still work, minus the image.
