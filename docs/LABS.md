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
  **we will have courses, and lessons like in huggingface soon**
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
- **Samples:** “Send to Teardown Bay” on a hex dump carries its bytes to the Teardown Bay, shown in a sandboxed frame.

## Chain Security Lab

Replays four real blockchain-bridge incidents in a small simulation, then asks you to find the line that trusted the
wrong thing and patch it. It runs entirely in the browser.

| Mission | Incident | Bug class | Level |
|---|---|---|---|
| Wormhole | February 2022: a forged signature check mints 120,000 wETH from nothing (about $320M) | Missing account validation | Intermediate |
| Aurora Rainbow Bridge | April 2022: a `DELEGATECALL` tricks the bridge into paying twice (a $6M bounty) | Context confusion | Advanced |
| Nomad | August 2022: a trusted root of `0x00` makes every unproven message look valid (about $190M) | Unsafe default / bad initialization | Intermediate |
| Ronin | March 2022: 5 of 9 validator keys reachable through one operator (about $625M) | Key compromise, non-independent quorum | Advanced |

A perfect run of all four missions (100 XP plus two 25 XP bonuses each) earns exactly the top rank, Astronomer.

### How a mission plays

Briefing, Replay, Audit, Patch, Debrief. The replay is a 3D canvas scene with these teaching aids:

- **Wire inspector** (under the scene). For every step: the call as a developer reads it, the decoded fields and
  storage reads, and the checks the receiving contract ran. Click a step to jump to it.
- **Live invariant.** Each mission states the property the bridge must keep (for example
  `Σ wETH minted ≤ Σ ETH locked`) and shows Holds or Violated as the replay runs.
- **Balance sheet.** Backing against claims on a log scale, with the unbacked gap called out.
- **Check cards on the canvas.** When a packet lands, the receiving component's checks tick off one at a time. A check
  drawn amber and marked "never run" is the missing validation that makes the exploit possible. In the patched replay
  the same card shows the check that now rejects it.
- **Follow camera, dimming, flow edges and state badges.** The camera eases toward the action, uninvolved actors step
  back, every step's path stays drawn once it has landed, and badges record what a component now believes
  (for example `confirmAt[0x00] = 1`). Packets carry a payload line (a hash, an opcode, a calldata fragment).
- **Transport.** Play, restart, previous and next step, 0.5x/1x/2x speed, a follow toggle, and a tick on the scrubber
  for each step.
- **Experiment bench.** After the replay, flip the vulnerable condition yourself (the account passed in, the call
  opcode, the initial root, the number of keys one operator holds) and see the outcome.
- **Technical deep dive** in the debrief, plus the signals a defender could have alerted on.

### Code

| File | Purpose |
|---|---|
| `chain-lab/types.ts` | The mission data model |
| `chain-lab/incidents/*.ts` | One file per incident: story, steps, technical data, code audit, bench, patches, deep dive |
| `chain-lab/missions.ts` | The mission list, sector-map positions and `TEASERS` (empty: all four are playable) |
| `chain-lab/timeline.ts` | Pure functions of time: step windows, meters, badges |
| `chain-lab/renderer.ts` | The canvas scene, including the check card |
| `chain-lab/SimStage.tsx` | Canvas, balance sheet, transport and follow camera |
| `chain-lab/Inspector.tsx`, `Bench.tsx` | The wire inspector and the experiment bench |
| `chain-lab/progress.ts` | XP and rank, stored in `iw.missions.v1` |

**Adding a mission.** Create `incidents/<id>.ts` exporting a `Mission`, add it to `MISSIONS`, `MAP_ORDER` and
`NODE_POS` in `missions.ts`, then run `npm run test:chain`. The conventions the validator enforces:

- `meters` is a pair: the first is the backing, the second the claims against it.
- Exactly one step has `blockable: true`. It must not carry `after`, must show a skipped check in `tech`, and must
  show a failing check in `techBlocked`. The patched replay stops at that step.
- Every line of the code audit that is not vulnerable needs a `note`, which is shown for a wrong guess.
- The bench must open on the vulnerable setup and be able to reach a safe one.
- The invariant holds before the attack and in the patched replay, and is violated at the end of the original.

Replay times are kept under 45 seconds. Dollar figures are as reported at the time; amounts inside a replay are
illustrative. Code is simplified for teaching and is not the original source.
