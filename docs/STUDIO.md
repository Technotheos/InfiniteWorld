Starship Studio

A music and production lab inside InfiniteWorld: a shared step sequencer and piano roll, a voice booth, a take timeline, an on-device exporter and a listening lounge.

Playing it: see the player's manual, STUDIO_MANUAL.md. It is generated from the same text as the in-app guide (frontend/src/studio/guideContent.ts), so edit that file and run npm run manual.
This file is for people working on the code: architecture, protocol, limits and the upload security model.
Where things live
Where	What
frontend/src/studio/StudioDoorway.tsx	The card on Home: waveform-to-pulsar ring, 90 BPM breathing, equalizer, "N producers on air", friend moons, sealed or open iris
StudioLab.tsx	Lobby: quick join, new public or private studio, code, invites
Deck.tsx	The room. BeatBay, PianoRoll, ChordTools, SpacePanel, Booth, Mixer, ExportPanel, Lounge are its panels, and SectionRail is its 01 to 06 jump bar
audio.ts, instruments.ts	Synth and drum kits, the beat-locked scheduler, 11 channels with shared reverb, tempo-synced delay and master filter, take looper, generated house loops, recorder, and the seven melodic instruments (synth fallback plus sample-pack loader, gliding 808)
theory.ts	Scales, key snapping, chord palette, inversions, strum and arpeggio, progression presets, bass from chords, delay times
rollEdit.ts	Pure editing logic for the piano roll: undo and redo of your own changes, quantize, transpose, humanize, paced sending
exportWav.ts, loudness.ts	Offline render to WAV (mix or stems, 16 or 24 bit) and BS.1770 loudness (LUFS) measurement
Guide.tsx, guideContent.ts	The in-app guide, and the single source of the manual
CreditsPanel.tsx	Lists the licence and credit of every recorded instrument pack in use
useStudio.ts, studioApi.ts, useBeat.ts	Socket state, REST calls, the shared beat clock
backend/studio_room.go	Server-authoritative room: sequencer, transport, roles, recording state, host controls, queue, publish consent
backend/studio_notes.go	The note list, key and scale lock, instruments, sends, master filter, pattern length, and all validation
backend/studio_http.go	Endpoints, WebSocket, upload handler, signed media, reports, takedown, ICE credentials
backend/studio_audio.go	Upload pipeline, storage, signing, retention
How the shared clock works

The server stores (epoch, offset, bpm). Every client measures its offset to the server clock with ping and pong (the smallest round trip wins) and computes the same beat. Lights read --b, one CSS variable set on each beat. Takes are snapped by the server to the beat on which the producer pressed Record.

Rooms and roles
Role	Can do
host	Everything a producer can, plus transport (play and pause), tempo, swing, kit, clear, pattern length, locking, inviting, muting, changing roles, kicking and closing
producer	Edit the beat, notes, key, instruments, mix and space; record takes; publish with consent
listener	Watch and listen
A room holds up to 12 members, 8 of them producers; the server allows 100 rooms.
A room is public, or private (invite-only). The host can also lock it ("no new arrivals") or limit it to friends. Public rooms count toward "producers on air" on Home.
If the host is gone for 90 seconds, the longest-serving producer takes over.
An empty room closes after 15 minutes (60 minutes while someone still holds an untransmitted take). A disconnected member who is not recording is forgotten after 5 minutes.
Protocol

HTTP (all need a login unless noted):

Endpoint	Purpose
POST /api/studio/rooms, /quick, /join	Create a room, quick-join a public one, join by code
GET /api/studio/ice	STUN and short-lived TURN credentials
/api/studio/invites	The caller's invitations
POST /api/studio/upload	Multipart room kind title declare file. declare=1 (a rights declaration) is required
/api/studio/media-url, GET /api/studio/media/	Mint a 60-second signed URL, then fetch the audio with it (signature is bound to item and user)
/api/studio/report, /api/studio/published	Report an item; list items published by their makers
GET /api/admin/studio/reports, POST /api/admin/studio/takedown	Moderators and admins only; the usual admin IP allowlist applies

WebSocket /ws/studio. The client first obtains a 45-second, single-use, room-scoped ticket and sends it as the subprotocol, never the login token. The server speaks the same {type, payload} JSON frames as the game rooms, with strict decoding (unknown fields are rejected) and a 16 KB frame limit. Message families:

Family	Messages
Time and beat	ping, step, vel, kit, mix, swing, clear, bpm, transport
Melody (Phase 2A)	note_add (one note or a whole chord or arpeggio, all or nothing), note_move, note_resize, note_vel, note_del, note_clear (host), key, instr, bars (host), send, nmix, fx
Recording and takes	rec, recording, ready, idle, take, publish, consent
Voice	voice, rtc (WebRTC offers and answers relayed between people in voice)
Room	chat, queue (the lounge queue), host (lock, invite-only, friends-only, invite, uninvite, mute, role, kick, close)
Session	reauth (renew the login in-band)

Producers only for edits, with per-type rate-limit buckets (one extra for chord adds). Every message is role-checked.

Limits
Thing	Limit
Beat grid	8 rows by 16 steps; tempo 60 to 180 BPM (default 90); swing 50 to 75 percent
Pattern length	1 to 8 bars (default 4)
Notes	256 per track, 768 in the pattern, 32 per add; pitch 24 to 96 (C1 to C7); velocity 1 to 127; no two notes of the same pitch overlap on a track; out-of-key notes are refused while Key lock is on
Mixer	11 channels (8 drum rows and 3 melodic tracks: chords, melody, bass or 808); delay feedback up to 90 percent
Chat	30 messages kept, 160 characters each
Lounge queue, invites	20 queued items, 24 invitations per room
Upload	WAV, MP3, OGG, FLAC or WebM; 24 MB raw, 40 MB after re-encoding; takes up to 180 s, lounge tracks up to 480 s; 150 MB and 60 items stored per user
Rates	12 uploads per hour, 20 reports per hour, 40 joins per minute
Time	Signed media URL 60 s; room ticket 45 s; TURN credentials 10 minutes; ffmpeg timeout 60 s
Upload and content security

Uploads go through these steps in order and fail closed at each one: streamed size cap into a private temp file (Content-Length is never trusted); real type from magic bytes (the extension and the browser's claim are ignored, SVG and HTML never pass); optional ClamAV scan through clamdscan; ffprobe in the sandbox (the container must match the magic bytes, the first audio stream must use an allow-listed codec, sane rate, channels and duration); ffmpeg re-encode to AAC in MP4 with -map_metadata -1, one audio stream kept, -protocol_whitelist file, an empty environment, ulimit CPU, memory and file-size limits, a hard timeout, and unshare -rn (no network) when the host allows it; then storage under a random 128-bit ID in STUDIO_DATA_DIR (mode 0700, outside any web root). The uploader's file name is never used for anything.

Playback uses a 60-second signed URL bound to the item and the user, with room membership re-checked on every fetch, X-Content-Type-Options: nosniff and Content-Disposition: attachment.

Rooms: the room-scoped ticket above, an Origin check, socket expiry tied to the login (reauth), role checks on every message, ephemeral TURN credentials (/api/studio/ice) and a relay-only switch, microphone and camera only after a click with a red indicator for everyone, and host lock, kick, mute, invite-only and friends-only. React escapes all user text, and the production CSP is extended only with media-src blob: (and worker-src blob:).

Content: items are private by default. Publishing needs every contributor's yes, and any of them can withdraw. The upload endpoint requires a rights declaration. Anyone can report an item; three distinct reporters quarantine it until a moderator looks, and moderators can take an item down. Logs hold metadata only. A sweeper runs every 5 minutes and deletes expired, orphaned and temporary files. Retention is STUDIO_RETENTION_HOURS (default 24); the items of a closed room go after 1 hour unless published.

Running it
Install ffmpeg (with ffprobe) and ideally clamav-daemon. Without ffmpeg and ffprobe, uploads are disabled. Without a scanner uploads still work (re-encoded but not scanned) unless STUDIO_REQUIRE_AV=1.
The settings are in the README: STUDIO_*, TURN_URLS, TURN_SECRET. Without TURN the "relay only" switch is greyed out and peers connect directly through STUN.
Serve the frontend with Permissions-Policy: microphone=(self), camera=(self). The stricter policy in the generic example (camera=(), microphone=()) would block voice in the studio and in game rooms.
Voice sending needs HTTPS (or localhost). Listening works without it.
Tests
bash
cd backend  && go vet ./... && go test -race ./...  # studio_test.go (pipeline, tickets, media, reports) and
                                                    # studio_notes_test.go (every note message and limit)
cd frontend && npm run check                        # theory, client/server parity, piano roll, loudness, in-app guide

npm run check includes a parity check: the allowlists for scales, instruments and delay divisions exist in both studio_notes.go and theory.ts, and the check fails if they drift apart.

Instruments and kits
Drum kits (frontend/public/studio-kits/<kit>/): boombap, trap, house and lofi, six sounds each. They are synthesised from scratch by frontend/scripts/make-kits.py (needs numpy and scipy), so they are royalty-free by construction. Drop CC0 WAVs over them with the same names to use recorded sounds.
Melodic instruments: piano, epiano, pad, pluck, bell, lead and sub808. No recorded packs are installed, so all of them play from the built-in synth. To add a pack see frontend/public/studio-instruments/README.md.
Known limits
Rooms, takes, reports and the file index live in memory, like game rooms. A restart ends every room, and leftover files are swept as orphans.
Host "mute" is enforced by the server (signalling is cut, recording refused) and by every client, but audio is peer to peer, so a modified client cannot be forced silent. Use Remove for that.
There is no global user-block feature, so only room-level kick and ban and the existing friends relationship are honoured.
Microphone latency is not compensated, so takes can sit a few tens of milliseconds late.
Undo and redo only touch your own piano-roll edits.
It has not been browser-tested end to end: try two browsers on one machine first, and run go vet ./... && go test ./... after any backend change.
Roadmap

Phase 1 (rooms, beat grid, booth, takes, lounge) and Phase 2A (the melody core) are done, and so are the first Phase 2B parts: undo and redo, export, the in-app guide and the credits panel. Still to come: saving and loading projects, an arrangement view, and vocals tools. Recorded piano and guitar packs are the biggest quality upgrade; the synth is a fallback, not the goal.