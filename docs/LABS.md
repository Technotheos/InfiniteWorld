# Labs

Three learning rooms that run in the browser. None of them needs a server room, except the Trace Lab's optional
voice desk. Progress is kept in `localStorage`, per browser.

| Lab | Code | Progress key |
|---|---|---|
| [Deep AI Lab](#deep-ai-lab) | `frontend/src/ai-lab/` | none yet |
| [Trace Lab](#trace-lab) | `frontend/src/trace-lab/` | `iw.trace.v1`, and `iw.trace.case.<id>` per case |
| [Chain Security Lab](#chain-security-lab) | `frontend/src/game/chain-lab/` | `iw.missions.v1` |

## Deep AI Lab

A room that opens the black box of AI algorithms: the problem that stalled researchers, the idea that solved it, the
math, the code, and a live model you can poke.

- **Lesson 1: Backpropagation.** A real neural network trains in your browser. Watch signals flow forward and error
  gradients flow backward, see the decision boundary and loss curve update live, and compare SGD with Adam on circles,
  XOR and spiral data. The vanishing gradient problem is visible in the animation.
- **From scratch.** The network (`ai-lab/nn.ts`) uses no ML libraries. It implements tanh and sigmoid layers, binary
  cross-entropy, backprop and Adam.
- **Own theme.** A "Neural Aurora" look (cyan, violet and pink on deep space) with an animated neural-field background.
- **Easy to extend.** Build a lesson component and set it as the `Component` of an entry in the `LESSONS` list in
  `ai-lab/AILab.tsx`. Entries without a component show as planned: Attention and Transformers, Tokenization (BPE),
  Diffusion models, and Policy gradients and PPO.
- **Discussion.** The room links to the `ai-deep-dive` chat room (`AI_CHAT_ROOM` in `App.tsx`).

## Trace Lab

Digital forensics. Seven breach cases worked from raw evidence, each scored, with a case desk, evidence viewers
(disk, hex, packet capture, process list, tables, blockchain), a notebook, a timeline and a replay of what the
attacker really did.

| # | Case | Evidence |
|---|---|---|
| 1 | The Quiet Employee | Disk forensics |
| 2 | Beacon | Network forensics |
| 3 | Ghost in the Memory | Memory forensics |
| 4 | Golden Ticket | Windows and Active Directory |
| 5 | Cloud Leak | Cloud forensics |
| 6 | Follow the Money | Blockchain forensics |
| 7 | Full Intrusion | The finale, every evidence type |

- **Code:** cases are plain data in `trace-lab/cases/c1.ts` to `c7.ts` and are listed in `cases/index.ts`. Viewers are
  in `trace-lab/viewers/`. There is no automated validator for case data yet, so after adding or editing evidence,
  open every case by hand and check each answer can be proven from the evidence.
- **Progress:** `localStorage` (`iw.trace.*`).
- **Desk line.** The **Desk line** button opens a private `trace-lab` room (`backend/maps/trace-lab.json`, voice
  enabled) and reuses the Cursed Relic mic, camera and chat stack, so you can work a case with friends. See
  [ROOMS.md](ROOMS.md).
- **Preview alone:** run `npm run dev` and open `/preview-trace.html`.

## Chain Security Lab

Replays real blockchain-bridge incidents in a small simulation, then asks you to find the line that trusted the wrong
thing and patch it. It runs entirely in the browser.

| Mission | Incident | Level |
|---|---|---|
| Wormhole | February 2022: a forged signature check mints 120,000 wETH from nothing (about $320M) | Intermediate |
| Aurora Rainbow Bridge | April 2022: a `DELEGATECALL` tricks the bridge into paying twice (a $6M bounty) | Advanced |

Missions are data in `chain-lab/missions.ts`; XP and rank come from `chain-lab/progress.ts` and appear on the Home card.