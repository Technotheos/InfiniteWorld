# Audit 001: Attacker-controlled bytes reach unsandboxed native decoders, chaining to secret theft and full account takeover

| | |
|---|---|
| Severity | High |
| Status | Mitigated 2026-12-30: ffmpeg runs under bubblewrap and uploads fail closed. A separate worker user and pinned ffmpeg are still open |
| Date | 2026-12-24 |
| Method | Static source review only. Nothing was executed, uploaded, or exploited. No specific decoder flaw was confirmed; this is a reachability and blast-radius analysis, not a working exploit |
| Affected | `backend/studio_audio.go`, `backend/library.go` |
| Supersedes | `001-media-sandbox-rce-risk.md` (same root cause, now traced through to concrete impact) |

## The chain

1. **Reach.** Signup is open to anyone. A fresh account can hit `/api/library/upload` (100/hour, 40 MB) or `/api/studio/upload` in any room it can transmit to.
2. **Content is attacker-controlled, not attacker-chosen-from-a-list.** Acceptance is a magic-byte sniff (`sniffAudio`/`sniffSong`) on the first ~12-64 bytes: `RIFF`/`WAVE`, `OggS`, `fLaC`, EBML + `"webm"`, `ID3`, or an MPEG frame-sync byte pattern; cover images need a JPEG/PNG/WebP header. None of this constrains anything past the header. Everything after those bytes is whatever the attacker writes, so a known-bad stream crafted against a specific ffmpeg demuxer/decoder (WebM/Matroska, FLAC, Vorbis, MP3, AAC/ALAC via the M4A path, or MJPEG/PNG/WebP for covers) reaches `ffprobe` and `ffmpeg` intact. ClamAV, where present, scans for known malware signatures and would not catch a decoder-targeting payload it has never seen.
3. **The isolation stops at the network.** `sandboxed()` wraps the call in `unshare -rn` only. There is no mount namespace, no chroot, no seccomp profile, no separate UID. The child shares the server's filesystem view and user, so a successful memory-corruption exploit in the decoder runs with the same file access as the API process itself — including `.env` (loaded into the process environment by `run.sh`, and in many deployments sitting in the same checked-out tree the server runs from) and every file under `STUDIO_DATA_DIR` (saved rooms, the label store, other users' re-encoded media).
4. **The one isolation layer that exists can silently fail open.** If `unshare -rn` is missing or doesn't work (container without `CAP_SYS_ADMIN`, kernel without unprivileged user namespaces, `STUDIO_NETNS=off`), `initStudioTools()` only logs a warning — uploads keep working, now with a decoder exploit that also has outbound network access.
5. **What that access buys an attacker.** `JWT_SECRET` is the single key behind every login (`auth.go`'s `jwtKey`) and every signed media/MAC URL (`studioKey`/`studioMAC` in `studio_audio.go` derive directly from it). Reading it from the environment or `.env` lets an attacker forge a valid HS256 JWT for **any** username, including one promoted to admin, bypassing `ValidateJWT` entirely — full authentication bypass, not just data exposure. Database credentials sitting alongside it extend this to the Postgres store.

## Why this is the highest-impact issue found

Every other control surface reviewed (JWT validation and signing, the admin IP-allowlist plus `X-Forwarded-For` trust logic, the SSRF fetcher's connect-time IP re-validation, signed-URL HMACs with constant-time comparison, chat/DM room authorization, invite token handling) holds up under adversarial input. This is the one place where attacker-chosen bytes are handed to memory-unsafe C code with the weakest isolation in the codebase, and where success cascades directly into forging identity for the whole app rather than compromising one feature.

## What is NOT claimed

- No specific ffmpeg/ffprobe CVE was identified or tested against the deployed version.
- This is not a demonstrated working exploit. It is a precise description of what stands between "attacker picks the bytes a native parser sees" and "attacker reads the signing key," which is the standard shape a real decoder CVE turns into impact.

## Remediation (in order of effect)

1. **Isolate the filesystem, not just the network**, with a sandbox such as `bubblewrap`: read-only system libraries, a private per-job directory containing only that job's input/output, no access to `STUDIO_DATA_DIR`'s sibling rooms, no access to the server's working directory or environment-defining files.
2. **Fail closed.** If the sandbox cannot be established, refuse uploads rather than warn and continue.
3. **Never let the media worker see `JWT_SECRET` or DB credentials.** Run it as a separate unprivileged user or a separate container with its own minimal environment; the main process should pass it only a file path and read back only a file path.
4. Pin and patch ffmpeg; consider a minimal build exposing only the demuxers/decoders in `allowedCodecs`/`demuxerFor` and `sniffCover`.
5. Set `STUDIO_REQUIRE_AV=1` in production, understanding it is a defense-in-depth layer, not a substitute for #1–#3.

## Verification after the fix

- From inside the sandboxed job, confirm `.env`, `STUDIO_DATA_DIR`, and the server's own working directory are not in the mount namespace at all (not just permission-denied).
- Confirm uploads are refused, not degraded, when the sandbox cannot be constructed.
- Confirm the media worker process has no `JWT_SECRET`/DB-credential environment variables set.
- Valid audio and cover uploads still succeed end-to-end.