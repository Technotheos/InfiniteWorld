# Game rooms: maps, missions and a server that referees

A **room** is a *map* (an ordered list of missions, written as JSON) run by a **server-authoritative referee**.
Players send intentions ("I clicked", "my text so far is..."). The server decides what they mean, times them,
scores them and ranks the result. New room types are new JSON files.

Code: `backend/game_*.go` and `backend/maps/` on the server, `frontend/src/game/` on the client.
Starship Studio is a separate system and is documented in [STUDIO.md](STUDIO.md).

## Included maps

| Map | Mode | Players | Missions |
|---|---|---|---|
| `arena` Quick Arena | versus | 1 to 8 | Reflex (reaction), Math Sprint, Type Storm |
| `cipher-lab` Cipher Lab | versus | 1 to 8 | Caesar, Base64, Hex, Binary. Each one teaches what the encoding really is |
| `spark` Social Spark | co-op | 2 to 6 | Three conversation missions. The team wins only if everyone agrees each one is done |
| `brain-bazaar` Brain Bazaar | versus | 1 to 8 | Estimate It, Fact or Fib, Chain Reaction. Bet coins on your own answers |
| `midnight-mystery` Midnight Mystery | versus | 4 to 6 | Two generated 3D crime cases (museum, lab) with secret roles: culprit, detective, witness, trickster |
| `cursed-relic` The Cursed Relic | versus | 2 to 6 | Two rounds of a 3D relic hunt, with voice and video |
| `trace-lab` Trace Lab Desk Line | co-op | 1 to 6 | A single talk mission. The Trace Lab's **Desk line** button opens it as a private room with voice. See [LABS.md](LABS.md#trace-lab) |

A map may allow up to 12 players; the shipped ones use 8 or fewer.

## How it plugs in

- **Server.** `main.go` creates the hub and registers it on the mux:

  ```go
  hub, err := NewGameHub()          // loads and validates every file in maps/
  if err != nil { log.Fatal(err) }
  hub.Register(mux)                 // GET /api/maps, POST /api/rooms, /api/rooms/quick, and /ws/game
  ```

  It reuses the auth stack (`ValidateJWT`, `AuthMiddleware`, `withSecurity`, `upgrader`, `wsLimiter`, `newBucket`).
  `/api/rooms` and `/api/rooms/quick` need a login; `/api/maps` does not.
- **Client.** There is no router library. `App.tsx` switches to the game screens with state
  (`playMode`, `gameCode`). `RoomPicker` lists the maps and takes a room code, and `GameRoom` runs the socket and
  renders `GameView`. Friend and profile "Join" buttons jump straight into a room through the social context.
- **Settings.** `VITE_API_URL` and, if different, `VITE_WS_URL` (see the [README](../README.md#configuration-reference)).
- **Preview without a backend.** Run `npm run dev` and open `/preview-rooms.html`. It renders every screen from
  fixtures (`src/game/dev/fixtures.ts`).

## Protocol (v1)

```text
server -> client   {"v":1, "type":"hello|state|chat|error|react|typing|rtc", "payload":{...}}
client -> server   {"type":"ready|start|act|chat|rematch|react|typing|voice|rtc|reauth", "payload":{...}}
```

| Client sends | Meaning |
|---|---|
| `ready {ready}` / `start` | Lobby: toggle ready; the host starts early |
| `act {op,...}` | A mission action: `click`, `answer {value}`, `progress {typed}`, `done {value}`, plus each mission's own ops |
| `chat {text}` | Up to 200 characters, 0.7 s cooldown |
| `react {id, emoji}` | Toggle an emoji on a chat message (👍 😂 😮 🔥 🎉 👏), 0.25 s cooldown |
| `typing` | "I'm typing" indicator, at most once per 1.5 s |
| `voice {on, mic, cam}` | Join or leave the room's voice chat (only on maps with `voice: true`) |
| `rtc {to, kind, sdp}` | WebRTC offer or answer, relayed only between two people who are both in voice |
| `rematch` | After a game: back to the lobby |
| `reauth` | Renew the login in-band (the new token must belong to the same account). See [SECURITY.md](../SECURITY.md#sessions) |

The server sends a full per-player `state` snapshot on every change (progress bars at most 5 times a second).
Private data (your current math question, your role) goes only to you.
Phases: `lobby > countdown > briefing > playing > reveal > ... > finished`.
Deadlines are server unix milliseconds; `state.now` lets the client correct for clock skew.

**Voice and video** are WebRTC, peer to peer. The server only relays offers and answers (it never reads the SDP),
checks that both people joined voice, and caps an SDP at 14 000 bytes. Media never passes through the server. The
client code is in `src/game/voice/`; `/voice-test.html` is a dev harness for it.

## Scoring

Each mission reports a raw number per player. The room converts it to **0 to 1000 relative to the best player**, so a
reaction test and a typing test weigh the same. The total is the sum, and ties share a place. Co-op maps ignore
ranking: the team wins if every mission completed.

## Add a room (no Go needed)

Drop `backend/maps/my-room.json`. Unknown fields and bad values fail at startup, not mid-game.

```json
{ "id": "duel", "name": "Duel", "tagline": "Two players, two games.", "theme": "aurora", "mode": "versus",
  "min_players": 2, "max_players": 2,
  "missions": [ { "kind": "math", "title": "Fast Maths", "brief": "...", "duration_ms": 20000 },
                { "kind": "cipher", "variant": "hex", "title": "Hex", "brief": "...", "rounds": 3, "duration_ms": 25000 } ] }
```

- **Kinds:** `reaction`, `math`, `typing`, `cipher`, `talk`, `bazaar`, `mystery`, `relic`.
- **Variants:** cipher `caesar|base64|hex|binary`; bazaar `estimate|fib|chain`; mystery `museum|lab|liner`
  (empty means random); relic `idol|lantern|mask` (empty means random).
- **Modes:** `versus` or `coop`. Add `"voice": true` to enable voice and video.
- **Themes with styles in the UI:** `nebula` (the default when omitted), `matrix`, `aurora`, `bazaar`, `noir`, `crypt`.
  The server does not check the theme name, so a typo silently gets no theme styling.
- Titles are required (40 characters at most).

## Add a mission kind

1. **Go:** implement the `Mission` interface in `game_missions.go` (`Start`, `Handle`, `Tick`, `Public`, `Private`,
   `Raw`, `Stats`, `Note`), register it in `newMission` and add it to `knownKinds` in `game_maps.go`.
2. **React:** add `missions/YourMission.tsx`, add one `case` in `GameView.tsx`, and add its types to `types.ts`.
3. Add a fixture scenario in `src/game/dev/fixtures.ts` and an expectation in `smoke.tsx` so the preview covers it.

## Brain Bazaar, Midnight Mystery and The Cursed Relic

These are ordinary mission kinds (`game_bazaar.go`, `game_mystery.go`, `game_relic.go`) with 3D scenes in
`frontend/src/game/three/` (three.js, loaded lazily the first time one of these rooms opens; without WebGL the
normal UI still works).

**bazaar** (`variant`: `estimate`, `fib`, `chain`; `rounds` = questions; `duration_ms` = time per question).
`act {op:"answer", value, bet}` with `bet` 1 to 3 (stake 50, 100 or 200). Estimate: a bullseye pays 2x, close pays 1x,
far off loses the stake. Fib and chain: right pays the stake plus a speed bonus, wrong loses it. Random market
events: bull (wins x2), crash (losses x2), tip (a hint). The biggest loser of a round gets a Wacky Penalty.
Questions live in `game_bazaar_bank.go`.

**mystery** (`variant`: `museum`, `lab`, `liner`; `duration_ms` = length of the interrogation phase).
Phases: intro > alibi > investigate > interrogate > vote > unmask. The case is generated per game, and `solvable()`
proves it can be cracked by logic: honest players' testimony never contradicts itself, while the culprit's lie about
the crime window names two innocents who each contradict it. Actions (`act`): `inquire {room,slot}` (a private camera
reading), `verify {target,slot}` (detective only, public), `tip {target?}` (the witness's is true, the culprit's and
trickster's are planted), `press {target,slot}`, `vote {target}`. Roles are private (`state.private`); the truth only
appears in `play.unmask` after the vote. New cases: add a theme to `mysteryThemes` in `game_mystery.go`.

**relic** (`variant`: `idol`, `lantern`, `mask`, or random). A cursed object is shown to everyone, then buried in one of
four named zones while everyone watches. Players walk a 3D map and dig. Phases: show > bury > hunt > found.
The exact burial point never leaves the server until the hunt is over. Each player gets a private five-band "heat"
reading from where they stand, and during a periodic **Wail** the curse lies and readings are scrambled for a few
seconds. Position is server-checked: clients send where they walk and the server clamps speed and bounds, and a dig
uses the position the server has, never one the client claims. Players have 6 digs, and a dig within 2.3 units of the
relic unearths it. Finders score by speed and everyone else by how close their best dig came.

## What is enforced server-side

- **Auth on every socket:** the JWT travels as a subprotocol, never in the URL, and the socket closes when the token
  expires unless the client renews it with `reauth`. Identity comes from the token, never from a message.
- **One goroutine per room** owns all state, timing and scores, so there are no locks and no shared state.
- **Limits:** 12 actions per second per connection (burst 24), 16 KB frames on game sockets (the 4 KB limit applies
  to the chat socket only), 200 rooms, 20 spectators per room.
- **Anti-cheat basics:** typing faster than 22 characters per second is rejected as paste or script.
- **Back-pressure:** a client that cannot keep up is dropped rather than allowed to stall the room, and empty rooms
  are freed.

## Honest limits

- Reaction is timed by the server on message arrival, so network latency is included for everyone (fair on average,
  not exact).
- Nothing is persisted: rooms and scores live in memory and vanish on restart. One server instance only.
- `clientIP` is the TCP peer unless `TRUSTED_PROXIES` is set, so behind an unconfigured proxy all users share one IP.
- There are no moderation tools for game rooms yet (report, mute, kick). Add them before opening rooms to strangers.
- Game voice is peer to peer and uses Google's public STUN server by default. For strict NATs you can add one TURN
  relay at build time with `VITE_TURN_URL`, `VITE_TURN_USER` and `VITE_TURN_PASS`. Those values are baked into the
  public JavaScript bundle, so use throwaway credentials, not your coturn shared secret. (The studio instead hands
  out short-lived TURN credentials from the server; see [STUDIO.md](STUDIO.md).)
- The UI has been type-checked, built and server-rendered screen by screen, but not browser-tested everywhere.
  Use `/preview-rooms.html` to look at every screen.

## Tests

```bash
cd backend  && go test -race ./...                   # game_test.go, game_relic_test.go and game_rooms_new_test.go:
                                                     # rules per mission, bots playing full games, auth, limits
cd frontend && npm install && npx vite-node src/game/dev/smoke.tsx
                                                     # server-renders every preview scenario and checks its content
```

`vite-node` is not a dependency, so `npx` fetches it on first use.

## Next

Persist results in PostgreSQL (`rooms`, `results`), report, mute and kick, more missions (trivia, word chain,
drawing), short-lived TURN credentials for game voice (the studio already has them), and a 3D skin that reads the
same `state`.