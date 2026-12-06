# InfiniteWorld

A real-time app of rooms, games, labs and a shared music studio, with real accounts and a server that
referees everything. Built as an alternative to the fakeness of social media.

> **Status: early development.** Not production ready. Read [Known limitations](#known-limitations) and
> [SECURITY.md](SECURITY.md) before exposing it to anyone.

## Why this exists

I'm tired of social media and how fake it is. I'm also tired of my own laziness: I hate wasting time even
though I do it all the time, and I want to change that by building something new and creative, with robust,
efficient and secure engineering. I'm not a senior engineer or an elite security researcher yet. I'm a curious
kid who wants to build things and see systems at lower, multi-layered levels. Let's see where this project
takes us. Ideas and designs for the app, the mascots and the engineering are very welcome.

## What's inside

| Area | What it is | Docs |
|---|---|---|
| **Accounts and security** | Sign-up, login, refresh-cookie sessions, roles, audit log, admin console | [SECURITY.md](SECURITY.md) |
| **Social** | Profiles, avatars, follows and friends, direct messages, presence | this file |
| **Game rooms** | Seven server-refereed maps: reflexes, ciphers, bets, a 3D mystery, a 3D relic hunt, conversation games, voice and video | [docs/ROOMS.md](docs/ROOMS.md) |
| **Starship Studio** | A shared beat grid, piano roll, voice booth, takes, export and a listening lounge | [docs/STUDIO.md](docs/STUDIO.md) · [manual](docs/STUDIO_MANUAL.md) |
| **Labs** | Deep AI Lab, Trace Lab (digital forensics), Chain Security Lab | [docs/LABS.md](docs/LABS.md) |
| **Mascots** | Three slugs (Embo, Jolt and Sprig) that live at the bottom of the screen | [below](#mascots) |

## Quick start

You need Docker (for PostgreSQL), Go (the version in `backend/go.mod`), and Node 22.6 or newer.

```bash
# 1. Configuration. .env is git-ignored; never commit it.
cp .env.example .env            # then fill in POSTGRES_* and JWT_SECRET
#   openssl rand -base64 48     # a good JWT_SECRET. Keep it stable, or everyone is logged out.

# 2. Database
docker compose up -d postgres
docker compose run --rm migrate # applies db/migrations (000001 to 000004)

# 3. Backend (port 8080)
cd backend
set -a; . ../.env; set +a       # Go does not read .env on its own
go run .                        # expect: "PostgreSQL connected"

# 4. Frontend (port 5173)
cd ../frontend
npm install
npm run dev
```

Open http://localhost:5173, sign up (password: 12 to 72 bytes), and you are in.

- **Make yourself an admin** (console only, never over HTTP): `cd backend && go run . promote <username>`.
  See [SECURITY.md](SECURITY.md#roles-and-permissions-iam).
- **Testing from a phone on your LAN** needs `COOKIE_SECURE=false` and your LAN address in `ALLOWED_ORIGINS`.
  See [SECURITY.md](SECURITY.md#pitfalls).
- **A local helper script:** `backend/run.sh` can wrap step 3 (load `.env`, set `ALLOWED_ORIGINS`, `exec go run .`).
  `.gitignore` excludes `*.sh`, so it is yours alone. Do not commit a machine-specific copy with your LAN address in it.
- **Studio uploads** also need `ffmpeg` and `ffprobe` on the server's `PATH`. Without them uploads are disabled and
  the rest of the studio still works. See [docs/STUDIO.md](docs/STUDIO.md#running-it).
- **Rolling a migration back:**
  `docker compose run --rm migrate -path=/migrations -database "postgres://USER:PASS@postgres:5432/DB?sslmode=disable" down 1`

## Configuration reference

This table is the one place that lists every setting. `.env.example` has the same names with comments.

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | none | Used by `docker-compose.yml` and by the Go server, which builds the connection URL from them. |
| `POSTGRES_HOST` | `127.0.0.1:5432` | Database host and port. |
| `POSTGRES_SSLMODE` | `disable` | Fine on loopback. Use `require` or `verify-full` for any remote database. |
| `DATABASE_URL` | none | A full URL. Takes priority over the `POSTGRES_*` values. |
| `ALLOW_MEMORY_STORE` | unset | `1` runs with throwaway in-memory users when no database is configured. Without a database and without this, the server refuses to start. |
| `JWT_SECRET` | none | **Required**, at least 32 characters. |
| `ALLOWED_ORIGINS` | empty | Comma-separated browser origins for CORS and the WebSocket origin check. Needed for a browser app on another origin. A malformed entry stops the server from starting. |
| `ADDR` | `:8080` | Listen address. |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | unset | If both are set the server speaks HTTPS and WSS itself. Otherwise run it behind a TLS proxy. |
| `COOKIE_SECURE` | `true` | `false` only for plain-http LAN testing. Never in production. |
| `ADMIN_ALLOWED_CIDRS` | `127.0.0.1/32,::1/128` | Who may reach `/api/admin/*`. Everyone else gets a 404. |
| `TRUSTED_PROXIES` | empty | Proxies whose `X-Forwarded-For` is believed. **Required behind nginx, Caddy or Cloudflare.** |
| `OUTBOUND_ALLOWED_HOSTS` | empty | Hosts server code may fetch (SSRF guard). Empty means no outbound fetches at all. |
| `STUDIO_DATA_DIR` | `./studio-data` | Where processed studio audio lives. Keep it outside any web root. Created with mode 0700. |
| `STUDIO_RETENTION_HOURS` | `24` | How long uploads are kept (1 to 720). Items of a closed room go after 1 hour unless published. |
| `STUDIO_REQUIRE_AV` | `0` | `1` refuses uploads whenever no `clamdscan` is available. |
| `STUDIO_AV` | on | `off` skips the antivirus scanner (development only). |
| `STUDIO_NETNS` | `on` | `off` skips the network-less `unshare -rn` sandbox for ffmpeg (only if your host forbids it). |
| `STUDIO_FFMPEG_MEM_KB` | `3145728` | Memory limit for the ffmpeg sandbox, in KB (minimum 262144). |
| `STUDIO_STUN_URLS` | none | STUN servers handed to browsers for voice. |
| `TURN_URLS`, `TURN_SECRET` | none | coturn relay in `use-auth-secret` mode. The secret needs 16 or more characters. Credentials expire after 10 minutes. |
| `TEST_DATABASE_URL` | unset | Enables the PostgreSQL tests. Without it they skip themselves. |
| `VITE_API_URL` | `http://localhost:8080` | Frontend build setting: the API base URL. |
| `VITE_WS_URL` | derived from `VITE_API_URL` | Frontend build setting: the WebSocket base URL. |
| `VITE_TURN_URL`, `VITE_TURN_USER`, `VITE_TURN_PASS` | unset | Frontend build settings: an optional TURN relay for game-room voice. They end up in the public bundle, so use throwaway credentials. |

## Project layout

```text
backend/            Go server (module room-engine-core)
  auth.go sessions.go iam.go admin.go audit.go     accounts, refresh sessions, roles, audit log
  netsec.go safefetch.go textsafe.go               origins and proxies, SSRF guard, text sanitising
  store*.go profile.go social.go dm.go presence.go PostgreSQL storage, profiles, friends, DMs, lobby socket
  ws.go                                            the chat socket (/ws)
  game_*.go maps/                                  game rooms and their JSON maps
  studio_*.go                                      Starship Studio
db/migrations/      000001 users and sessions, 000002 profiles, 000003 security and IAM, 000004 social
frontend/           React 18, TypeScript, Vite, Tailwind
  src/pages/ components/ social/ hooks/ session.ts   app shell, Home, Settings, Admin, Profile, auth
  src/game/                                          game rooms UI, voice, 3D scenes, Chain Security Lab
  src/studio/                                        Starship Studio UI, audio engine, music theory
  src/trace-lab/ ai-lab/ mascot/ sound/              labs, mascots, UI sounds
  scripts/                                           tests, manual generator, asset builders
docs/               ROOMS.md, STUDIO.md, LABS.md, STUDIO_MANUAL.md (generated)
docker-compose.yml  PostgreSQL 15 and a one-shot migration runner
```

## Tests and checks

```bash
# Backend. Without TEST_DATABASE_URL the PostgreSQL tests skip themselves.
cd backend
go vet ./... && go test -race ./...
TEST_DATABASE_URL='postgres://USER:PASS@127.0.0.1:5432/DB?sslmode=disable' go test ./...

# Frontend. No install needed for these; they need Node 22.6 or newer.
cd frontend
npm run check                      # music theory, client/server parity, piano roll, loudness, in-app guide
node scripts/security-check.mjs    # fails on innerHTML, eval, tokens in storage or URLs, token logging
npm run manual                     # regenerates docs/STUDIO_MANUAL.md from src/studio/guideContent.ts
```

The Go code has 108 test functions in 16 files: auth, sessions and refresh rotation, IAM, SSRF, text safety,
profiles, social, game rooms, studio, and an SQL guard that fails if any query is built from strings.
[ROOMS.md](docs/ROOMS.md#tests) and [STUDIO.md](docs/STUDIO.md#tests) list the extra commands for their areas.

## Frontend and design

A dark, celestial theme built with React, TypeScript and Tailwind.

- **Starfield** (`Starfield.tsx`): a canvas background with cursor parallax, constellation lines, shooting stars and
  a hyperspace warp. It is sharp on high-DPI screens and respects `prefers-reduced-motion`.
- **Auth pages** (`Login.tsx`, `Signup.tsx`, `AuthShell.tsx`): a glass card that tilts toward the cursor, an orbiting
  logo, a show/hide password toggle and a strength meter. A successful login plays the warp.
- **Home** (`pages/Home.tsx`): cards for rooms, labs and the studio, a "Random Adventure" button, an engine status
  badge driven by real connection state, and the friends panel.
- **Session** (`session.ts`, `authApi.ts`): the access token lives in memory only; the page restores the login from
  the `iw_rt` refresh cookie. Forms validate with the same rules as the server and show its error messages.
- **Accessibility:** labelled inputs, `autocomplete` attributes, focus rings, `role="alert"` on errors, and
  semantic `nav` and `main` landmarks.
- **Navigation** is state-based inside `App.tsx` (there is no router library), so deep links are not supported yet.
- **Dev preview pages**, served by `npm run dev`: `/preview-home.html`, `/preview-rooms.html` (every game screen
  with fixtures, no backend needed), `/preview-trace.html` and `/voice-test.html`.

## Mascots

Three slugs live in `src/mascot/`: **Embo** the fire slug (the joker), **Jolt** (electricity) and **Sprig** (nature).
They wander, wave, juggle sparks, trip over nothing, crack jokes in speech bubbles and fall asleep if you leave them
alone. Their eyes follow the cursor, and poking them repeatedly gets increasingly dramatic. They are drawn in SVG
and animated with CSS, so there are no extra dependencies, and they respect `prefers-reduced-motion`.

Tap a slug's icon (🔥 ⚡ 🌿) to let it out of the basket, and tap again to send it back. Which slugs are out is
remembered in `localStorage` under `mascot:out`. Each character's name, colours and jokes are data in
`characters.tsx`, so adding lines or a new slug is easy.

Other components can make the slugs react to what is happening:

```tsx
const mascot = useMascot();
mascot.say("Nice one!");                  // the lead slug speaks
mascot.react("cheer", "You won!");        // every slug that is out poses; the lead also speaks
// poses: idle, walk, wave, surprised, sleep, trip, dizzy, cheer, juggle, sad
// also: mascot.release(id), collect(id), releaseAll(), collectAll(), out, hidden
```

## Persistence

**In PostgreSQL:** users and bcrypt hashes, profiles, follows and friends, refresh-token chains, the
append-only audit log, and role and disabled state.
**On disk:** processed studio audio under `STUDIO_DATA_DIR`.
**In the browser (`localStorage`):** lab progress (`iw.*` keys), mascot choices and sound preferences.
**In memory only, so lost on restart:**

- game rooms and scores, studio rooms, takes, reports and the studio file index (leftover files are swept as orphans),
  and chat history;
- the login lockout, rate limiters, and two short caches: user existence (30 s) and account state (5 s).

If PostgreSQL errors, the existence check fails closed. The server will not silently fall back to in-memory users
unless you set `ALLOW_MEMORY_STORE=1`. On boot it retries the connection for about 20 s and refuses to start if the
`users` table is missing (run the migrations).
# InfiniteWorld

A real-time app of rooms, games, labs and a shared music studio, with real accounts and a server that
referees everything. Built as an alternative to the fakeness of social media.

> **Status: early development.** Not production ready. Read [Known limitations](#known-limitations) and
> [SECURITY.md](SECURITY.md) before exposing it to anyone.

## Why this exists

I'm tired of social media and how fake it is. I'm also tired of my own laziness: I hate wasting time even
though I do it all the time, and I want to change that by building something new and creative, with robust,
efficient and secure engineering. I'm not a senior engineer or an elite security researcher yet. I'm a curious
kid who wants to build things and see systems at lower, multi-layered levels. Let's see where this project
takes us. Ideas and designs for the app, the mascots and the engineering are very welcome.

## What's inside

| Area | What it is | Docs |
|---|---|---|
| **Accounts and security** | Sign-up, login, refresh-cookie sessions, roles, audit log, admin console | [SECURITY.md](SECURITY.md) |
| **Social** | Profiles, avatars, follows and friends, direct messages, presence | this file |
| **Game rooms** | Seven server-refereed maps: reflexes, ciphers, bets, a 3D mystery, a 3D relic hunt, conversation games, voice and video | [docs/ROOMS.md](docs/ROOMS.md) |
| **Starship Studio** | A shared beat grid, piano roll, voice booth, takes, export and a listening lounge | [docs/STUDIO.md](docs/STUDIO.md) · [manual](docs/STUDIO_MANUAL.md) |
| **Labs** | Deep AI Lab, Trace Lab (digital forensics), Chain Security Lab | [docs/LABS.md](docs/LABS.md) |
| **Mascots** | Three slugs (Embo, Jolt and Sprig) that live at the bottom of the screen | [below](#mascots) |

## Quick start

You need Docker (for PostgreSQL), Go (the version in `backend/go.mod`), and Node 22.6 or newer.

```bash
# 1. Configuration. .env is git-ignored; never commit it.
cp .env.example .env            # then fill in POSTGRES_* and JWT_SECRET
#   openssl rand -base64 48     # a good JWT_SECRET. Keep it stable, or everyone is logged out.

# 2. Database
docker compose up -d postgres
docker compose run --rm migrate # applies db/migrations (000001 to 000005)

# 3. Backend (port 8080)
cd backend
set -a; . ../.env; set +a       # Go does not read .env on its own
go run .                        # expect: "PostgreSQL connected"

# 4. Frontend (port 5173)
cd ../frontend
npm install
npm run dev
```

Open http://localhost:5173, sign up (password: 12 to 72 bytes), and you are in.

- **Make yourself an admin** (console only, never over HTTP): `cd backend && go run . promote <username>`.
  See [SECURITY.md](SECURITY.md#roles-and-permissions-iam).
- **Testing from a phone on your LAN** needs `COOKIE_SECURE=false` and your LAN address in `ALLOWED_ORIGINS`.
  See [SECURITY.md](SECURITY.md#pitfalls).
- **A local helper script:** `backend/run.sh` can wrap step 3 (load `.env`, set `ALLOWED_ORIGINS`, `exec go run .`).
  `.gitignore` excludes `*.sh`, so it is yours alone. Do not commit a machine-specific copy with your LAN address in it.
- **Studio uploads** also need `ffmpeg` and `ffprobe` on the server's `PATH`. Without them uploads are disabled and
  the rest of the studio still works. See [docs/STUDIO.md](docs/STUDIO.md#running-it).
- **Rolling a migration back:**
  `docker compose run --rm migrate -path=/migrations -database "postgres://USER:PASS@postgres:5432/DB?sslmode=disable" down 1`

## Configuration reference

This table is the one place that lists every setting. `.env.example` has the same names with comments.

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | none | Used by `docker-compose.yml` and by the Go server, which builds the connection URL from them. |
| `POSTGRES_HOST` | `127.0.0.1:5432` | Database host and port. |
| `POSTGRES_SSLMODE` | `disable` | Fine on loopback. Use `require` or `verify-full` for any remote database. |
| `DATABASE_URL` | none | A full URL. Takes priority over the `POSTGRES_*` values. |
| `CHAT_RETENTION_DAYS` | `90` | How long saved chat lines (rooms and direct messages) are kept, 1 to 3650 days. A janitor purges older rows every 6 hours. |
| `PUBLIC_APP_URL` | unset | Backend: your public site address (`https://your.site`, no path). Used for absolute `og:url` and `og:image` in link previews. |
| `ALLOW_MEMORY_STORE` | unset | `1` runs with throwaway in-memory users when no database is configured. Without a database and without this, the server refuses to start. |
| `JWT_SECRET` | none | **Required**, at least 32 characters. |
| `ALLOWED_ORIGINS` | empty | Comma-separated browser origins for CORS and the WebSocket origin check. Needed for a browser app on another origin. A malformed entry stops the server from starting. |
| `ADDR` | `:8080` | Listen address. |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | unset | If both are set the server speaks HTTPS and WSS itself. Otherwise run it behind a TLS proxy. |
| `COOKIE_SECURE` | `true` | `false` only for plain-http LAN testing. Never in production. |
| `ADMIN_ALLOWED_CIDRS` | `127.0.0.1/32,::1/128` | Who may reach `/api/admin/*`. Everyone else gets a 404. |
| `TRUSTED_PROXIES` | empty | Proxies whose `X-Forwarded-For` is believed. **Required behind nginx, Caddy or Cloudflare.** |
| `OUTBOUND_ALLOWED_HOSTS` | empty | Hosts server code may fetch (SSRF guard). Empty means no outbound fetches at all. |
| `STUDIO_DATA_DIR` | `./studio-data` | Where processed studio audio lives. Keep it outside any web root. Created with mode 0700. |
| `STUDIO_RETENTION_HOURS` | `24` | How long uploads are kept (1 to 720). Items of a closed room go after 1 hour unless published. |
| `STUDIO_REQUIRE_AV` | `0` | `1` refuses uploads whenever no `clamdscan` is available. |
| `STUDIO_AV` | on | `off` skips the antivirus scanner (development only). |
| `STUDIO_NETNS` | `on` | `off` skips the network-less `unshare -rn` sandbox for ffmpeg (only if your host forbids it). |
| `STUDIO_FFMPEG_MEM_KB` | `3145728` | Memory limit for the ffmpeg sandbox, in KB (minimum 262144). |
| `STUDIO_STUN_URLS` | none | STUN servers handed to browsers for voice. |
| `TURN_URLS`, `TURN_SECRET` | none | coturn relay in `use-auth-secret` mode. The secret needs 16 or more characters. Credentials expire after 10 minutes. |
| `TEST_DATABASE_URL` | unset | Enables the PostgreSQL tests. Without it they skip themselves. |
| `VITE_API_URL` | `http://localhost:8080` | Frontend build setting: the API base URL. |
| `VITE_WS_URL` | derived from `VITE_API_URL` | Frontend build setting: the WebSocket base URL. |
| `VITE_PUBLIC_URL` | unset | Frontend build setting: your public site address, so the production build carries absolute `og:url` and `og:image` tags. |
| `VITE_TURN_URL`, `VITE_TURN_USER`, `VITE_TURN_PASS` | unset | Frontend build settings: an optional TURN relay for game-room voice. They end up in the public bundle, so use throwaway credentials. |

## Project layout

```text
backend/            Go server (module room-engine-core)
  auth.go sessions.go iam.go admin.go audit.go     accounts, refresh sessions, roles, audit log
  netsec.go safefetch.go textsafe.go               origins and proxies, SSRF guard, text sanitising
  store*.go profile.go social.go dm.go presence.go PostgreSQL storage, profiles, friends, DMs, lobby socket
  ws.go chat.go store_chat.go                      the chat socket (/ws), saved chat history, daily streaks
  links.go share.go                                invitations and room codes, link previews (/og/)
  game_*.go maps/                                  game rooms and their JSON maps
  studio_*.go                                      Starship Studio
db/migrations/      000001 users and sessions, 000002 profiles, 000003 security and IAM, 000004 social,
                    000005 chat history and streaks
frontend/           React 18, TypeScript, Vite, Tailwind
  src/pages/ components/ social/ hooks/ session.ts   app shell, Home, Settings, Admin, Profile, auth
  src/router/ share/                                 URL router (deep links, back button), invitations
  src/game/                                          game rooms UI, voice, 3D scenes, Chain Security Lab
  src/studio/                                        Starship Studio UI, audio engine, music theory
  src/trace-lab/ ai-lab/ mascot/ sound/              labs, mascots, UI sounds
  scripts/                                           tests, manual generator, asset builders
docs/               ROOMS.md, STUDIO.md, LABS.md, STUDIO_MANUAL.md (generated)
docker-compose.yml  PostgreSQL 15 and a one-shot migration runner
```

## Tests and checks

```bash
# Backend. Without TEST_DATABASE_URL the PostgreSQL tests skip themselves.
cd backend
go vet ./... && go test -race ./...
TEST_DATABASE_URL='postgres://USER:PASS@127.0.0.1:5432/DB?sslmode=disable' go test ./...

# Frontend. No install needed for these; they need Node 22.6 or newer.
cd frontend
npm run check                      # music theory, client/server parity, piano roll, loudness, in-app guide
node scripts/security-check.mjs    # fails on innerHTML, eval, tokens in storage or URLs, token logging
npm run manual                     # regenerates docs/STUDIO_MANUAL.md from src/studio/guideContent.ts
```

The Go code has 121 test functions in 18 files: auth, sessions and refresh rotation, IAM, SSRF, text safety,
profiles, social, game rooms, studio, and an SQL guard that fails if any query is built from strings.
[ROOMS.md](docs/ROOMS.md#tests) and [STUDIO.md](docs/STUDIO.md#tests) list the extra commands for their areas.

## Frontend and design

A dark, celestial theme built with React, TypeScript and Tailwind.

- **Starfield** (`Starfield.tsx`): a canvas background with cursor parallax, constellation lines, shooting stars and
  a hyperspace warp. It is sharp on high-DPI screens and respects `prefers-reduced-motion`.
- **Auth pages** (`Login.tsx`, `Signup.tsx`, `AuthShell.tsx`): a glass card that tilts toward the cursor, an orbiting
  logo, a show/hide password toggle and a strength meter. A successful login plays the warp.
- **Home** (`pages/Home.tsx`): cards for rooms, labs and the studio, a "Random Adventure" button, an engine status
  badge driven by real connection state, and the friends panel.
- **Session** (`session.ts`, `authApi.ts`): the access token lives in memory only; the page restores the login from
  the `iw_rt` refresh cookie. Forms validate with the same rules as the server and show its error messages.
- **Accessibility:** labelled inputs, `autocomplete` attributes, focus rings, `role="alert"` on errors, and
  semantic `nav` and `main` landmarks.
- **Navigation** uses a small History-API router in `src/router/` (no library). Every page has a real address
  (`/r/CODE`, `/u/name`, `/lab/trace/beacon`, ...), so the Back button, bookmarks and shared links work. A production
  host must serve `index.html` for unknown paths. See [SECURITY.md](SECURITY.md#deep-links-room-codes-and-invitations).
- **Dev preview pages**, served by `npm run dev`: `/preview-home.html`, `/preview-rooms.html` (every game screen
  with fixtures, no backend needed), `/preview-trace.html` and `/voice-test.html`.

## Mascots

Three slugs live in `src/mascot/`: **Embo** the fire slug (the joker), **Jolt** (electricity) and **Sprig** (nature).
They wander, wave, juggle sparks, trip over nothing, crack jokes in speech bubbles and fall asleep if you leave them
alone. Their eyes follow the cursor, and poking them repeatedly gets increasingly dramatic. They are drawn in SVG
and animated with CSS, so there are no extra dependencies, and they respect `prefers-reduced-motion`.

Tap a slug's icon (🔥 ⚡ 🌿) to let it out of the basket, and tap again to send it back. Which slugs are out is
remembered in `localStorage` under `mascot:out`. Each character's name, colours and jokes are data in
`characters.tsx`, so adding lines or a new slug is easy.

Other components can make the slugs react to what is happening:

```tsx
const mascot = useMascot();
mascot.say("Nice one!");                  // the lead slug speaks
mascot.react("cheer", "You won!");        // every slug that is out poses; the lead also speaks
// poses: idle, walk, wave, surprised, sleep, trip, dizzy, cheer, juggle, sad
// also: mascot.release(id), collect(id), releaseAll(), collectAll(), out, hidden
```

## Persistence

**In PostgreSQL:** users and bcrypt hashes, profiles, follows and friends, refresh-token chains, the
append-only audit log, role and disabled state, **chat history (lab chats and direct messages, kept for
`CHAT_RETENTION_DAYS`, stored as plain text)** and daily streaks.
**On disk:** processed studio audio under `STUDIO_DATA_DIR`.
**In the browser (`localStorage`):** lab progress (`iw.*` keys), mascot choices and sound preferences.
**In memory only, so lost on restart:**

- game rooms and scores, studio rooms, takes, reports and the studio file index (leftover files are swept as orphans);
- the login lockout, rate limiters, and two short caches: user existence (30 s) and account state (5 s).

If PostgreSQL errors, the existence check fails closed. The server will not silently fall back to in-memory users
unless you set `ALLOW_MEMORY_STORE=1`. On boot it retries the connection for about 20 s and refuses to start if the
`users` table is missing (run the migrations).

## Tech stack

- **Backend:** Go (`net/http`, `gorilla/websocket`, `pgx/v5`, `golang-jwt/v5`, bcrypt).
- **Frontend:** React 18, TypeScript, Vite 5, Tailwind CSS 3, Framer Motion, three.js, lucide-react.
- **Database:** PostgreSQL 15 through Docker Compose, bound to `127.0.0.1` only, with migrations by `migrate/migrate`.
- **Studio tooling:** `ffmpeg` and `ffprobe` (required for uploads), optional ClamAV, optional coturn for voice relay.
- **Not in the repo yet:** a FastAPI service, Redis and a `Dockerfile`. The API and the frontend run on the host.
  Redis would be needed before running more than one server instance.

## Known limitations

- One server instance only: rate limits, lockouts, caches, rooms and scores are in memory.
- No MFA, no email verification and no password reset. A forgotten password cannot be recovered.
- No moderation tools for game rooms (report, mute, kick) yet; the studio has them.
- No CI workflow is committed yet. Run the checks above by hand.
- Not browser-tested end to end in every area; see the "limits" sections of the area docs.

## Documentation map

| File | Contents |
|---|---|
| [README.md](README.md) | This overview, setup, configuration, tests |
| [SECURITY.md](SECURITY.md) | Security model, configuration, deployment checklist, what is not covered |
| [docs/ROOMS.md](docs/ROOMS.md) | Game rooms: maps, missions, protocol, scoring, adding content |
| [docs/STUDIO.md](docs/STUDIO.md) | Starship Studio internals: architecture, protocol, limits, upload security |
| [docs/STUDIO_MANUAL.md](docs/STUDIO_MANUAL.md) | The player's manual. **Generated** from `frontend/src/studio/guideContent.ts`; edit that file, then `npm run manual` |
| [docs/LABS.md](docs/LABS.md) | Deep AI Lab, Trace Lab, Chain Security Lab |
| [frontend/public/studio-instruments/README.md](frontend/public/studio-instruments/README.md) | Adding recorded instrument packs, with the licence rules |
## Tech stack

- **Backend:** Go (`net/http`, `gorilla/websocket`, `pgx/v5`, `golang-jwt/v5`, bcrypt).
- **Frontend:** React 18, TypeScript, Vite 5, Tailwind CSS 3, Framer Motion, three.js, lucide-react.
- **Database:** PostgreSQL 15 through Docker Compose, bound to `127.0.0.1` only, with migrations by `migrate/migrate`.
- **Studio tooling:** `ffmpeg` and `ffprobe` (required for uploads), optional ClamAV, optional coturn for voice relay.
- **Not in the repo yet:** a FastAPI service, Redis and a `Dockerfile`. The API and the frontend run on the host.
  Redis would be needed before running more than one server instance.

## Known limitations

- One server instance only: rate limits, lockouts, caches, rooms and scores are in memory.
- No MFA, no email verification and no password reset. A forgotten password cannot be recovered.
- No moderation tools for game rooms (report, mute, kick) yet; the studio has them.
- No CI workflow is committed yet. Run the checks above by hand.
- Not browser-tested end to end in every area; see the "limits" sections of the area docs.

## Documentation map

| File | Contents |
|---|---|
| [README.md](README.md) | This overview, setup, configuration, tests |
| [SECURITY.md](SECURITY.md) | Security model, configuration, deployment checklist, what is not covered |
| [docs/ROOMS.md](docs/ROOMS.md) | Game rooms: maps, missions, protocol, scoring, adding content |
| [docs/STUDIO.md](docs/STUDIO.md) | Starship Studio internals: architecture, protocol, limits, upload security |
| [docs/STUDIO_MANUAL.md](docs/STUDIO_MANUAL.md) | The player's manual. **Generated** from `frontend/src/studio/guideContent.ts`; edit that file, then `npm run manual` |
| [docs/LABS.md](docs/LABS.md) | Deep AI Lab, Trace Lab, Chain Security Lab |
| [frontend/public/studio-instruments/README.md](frontend/public/studio-instruments/README.md) | Adding recorded instrument packs, with the licence rules |