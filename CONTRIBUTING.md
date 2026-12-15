# Contributing to InfiniteWorld

Thank you for wanting to help. Contributions are welcome: bug fixes, tests, documentation, accessibility, performance,
security hardening, and new content for the rooms and labs.

InfiniteWorld is **source-available, not open source**. You can read the code, run it on your own machine and send
improvements back, but you cannot reuse it for your own product or service. Read the [LICENSE](LICENSE) before you
start. The short version: your changes are for this project.

## Before you start

- **Small fixes** (a bug, a typo, a missing test): open a pull request directly.
- **Anything larger** (a new room, lab, mission or feature): open an issue first and describe what you want to build.
  This saves you from writing something that doesn't fit the project's direction.
- **Security problems:** do **not** open a public issue. Email amiineharban@gmail.com with the details and steps to
  reproduce, and give a reasonable time to fix it before you share it. See [SECURITY.md](SECURITY.md) for how
  security is handled.

## Setting up

Follow the **Quick start** in the [README](README.md): Docker for PostgreSQL, Go for the backend and Node 22.6 or
newer for the frontend. Never commit your `.env` file or any secret.

## Making a change

1. Fork the repository and create a branch with a short, clear name (`fix-chat-scroll`, `add-mission-pack`).
2. Keep each pull request to **one thing**. Small, focused changes are reviewed faster.
3. Run the checks that match what you changed, and make sure they pass:

   ```bash
   # backend
   cd backend && go vet ./... && go test -race ./...

   # frontend
   cd frontend
   npm run check
   npx tsc --noEmit -p .
   node scripts/security-check.mjs
   ```

4. Add or update tests when you fix a bug or add behavior. Update the relevant document in `docs/` if you change how
   something works.
5. Open a pull request and say what it changes, why, and how you tested it. Add screenshots or a short recording for
   anything visual.

## What we look for

- **Security first.** The server decides, the client only displays. No `innerHTML`, `eval`, tokens in storage or URLs,
  or secrets in logs (the security check enforces much of this). Validate input on the server.
- **Accessible by default.** Real buttons with labels, visible focus rings, good contrast, keyboard support, and
  `prefers-reduced-motion` respected for animation.
- **Match the existing style.** Follow the look and conventions of the code around your change: the dark surfaces with
  gold and violet accents, and the existing file layout and naming. Prefer small, readable code over clever code.
- **No new dependencies** without a good reason, explained in the pull request.
- **Generated files:** the player's manual in `docs/STUDIO_MANUAL.md` is generated. Edit
  `frontend/src/studio/guideContent.ts`, then run `npm run manual`.

## Your contribution and the license

By submitting a pull request or any other contribution, you confirm that you wrote it or have the right to submit it,
and you agree to the contribution terms in section 3 of the [LICENSE](LICENSE). In short: you keep your copyright, and
you give the project owner a permanent license to use, change and relicense your contribution, including commercially.
Please do not submit code you copied from another project, or material you do not have the right to share. If you add
third-party material (such as audio or fonts), say where it comes from and under what license.

## Behaving well

Be respectful and constructive in issues, reviews and discussions. Criticize code, not people. Harassment,
discrimination and personal attacks are not tolerated, and the maintainer may close discussions, reject
contributions or block people who engage in them.

## Review

The maintainer reviews contributions when time allows, and may ask for changes, suggest a different approach, or
decline a contribution that does not fit the project. A rejection is not a judgment of you. Thanks for helping.