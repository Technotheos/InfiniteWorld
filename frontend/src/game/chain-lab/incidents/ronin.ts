import type { Mission } from '../types';

export const ronin: Mission = {
  id: 'ronin',
  title: 'Ronin',
  chain: 'Ethereum ↔ Ronin (Axie Infinity)',
  date: 'Mar 23, 2022',
  loss: '~$625M',
  difficulty: 'Advanced',
  vulnClass: 'Key compromise / quorum not independent',
  tagline: 'Compromised validator keys, noticed six days later.',
  story: [
    'The Ronin bridge released funds when 5 of its 9 validators signed a withdrawal. On paper that is a decent quorum. In practice Sky Mavis, the studio behind Axie Infinity, ran 4 of those validators itself.',
    'In November 2021 the Axie DAO validator had let Sky Mavis sign on its behalf to cope with heavy load. The permission was never removed. That made 5 signatures reachable from one company’s infrastructure.',
    'In March 2022 an attacker got into Sky Mavis systems (reported as a fake job offer that delivered malware), used those keys, and forged two withdrawals. Nobody noticed for six days, until a user could not withdraw.',
  ],
  facts: [
    { k: 'Stolen', v: '173,600 ETH and 25.5M USDC, about $625M' },
    { k: 'Root cause', v: 'Quorum of 5 reachable through one operator' },
    { k: 'Detected', v: 'Six days later, by a user' },
  ],
  watchFor: [
    'The contract code is correct. The question is who controls the keys.',
    'Count the signatures the attacker gathers, and where each one comes from.',
    'Read the quorum check in the inspector: it passes honestly, on forged intent.',
    'Notice how long the story keeps running after the money has left.',
  ],
  actors: [
    { id: 'user', label: 'Honest user', pos: [-7.6, -1.6, 0], kind: 'core', hue: 'gold' },
    { id: 'atk', label: 'Attacker', pos: [-1.4, 1.2, 5.2], kind: 'shard', hue: 'ember' },
    { id: 'sm', label: 'Sky Mavis validators', sub: '4 of 9 keys, one operator', pos: [-5.8, 4.4, -1.0], kind: 'swarm', hue: 'violet' },
    { id: 'dao', label: 'Axie DAO validator', sub: '5th key, stale allowlist', pos: [-1.2, 3, -3.2], kind: 'core', hue: 'violet' },
    { id: 'bridge', label: 'Bridge contract', sub: 'needs 5 of 9 signatures', pos: [2.6, 0, 0], kind: 'gate', hue: 'violet' },
    { id: 'vault', label: 'Bridge vault', sub: 'ETH and USDC', pos: [7.2, 0, 0], kind: 'core', hue: 'mint' },
  ],
  steps: [
    {
      from: 'user', to: 'bridge', kind: 'ok', title: 'An honest withdrawal request', chip: 'withdraw 10 ETH',
      payload: 'burn on Ronin',
      detail: 'A user burns 10 ETH worth of tokens on Ronin and asks to withdraw on Ethereum.',
      tech: {
        call: 'Ronin gateway: requestWithdrawal(token, amount = 10 ETH)',
        rows: [
          { k: 'burned on Ronin', v: '10 ETH', tone: 'ok' },
          { k: 'withdrawalId', v: 'n', },
        ],
      },
    },
    {
      from: 'sm', to: 'bridge', kind: 'sig', title: 'Validators co-sign', chip: '5 of 9 sigs',
      payload: 'sigs[0..4]',
      detail: 'Validators watch the burn and each signs the withdrawal. The bridge collects 5 signatures from the 9 validators.',
      after: { authorised: 10 },
      tech: {
        call: 'withdrawERC20For(withdrawalId, user, token, amount, signatures)',
        rows: [
          { k: 'signed hash', v: 'keccak256("withdrawERC20", id, user, token, amount)' },
          { k: 'distinct valid signers', v: '5', tone: 'ok' },
          { k: 'threshold', v: '5 of 9' },
        ],
        checks: [
          { label: 'each signature recovers to a validator', pass: true },
          { label: 'signers are distinct', pass: true },
          { label: 'valid signers ≥ threshold (5)', pass: true },
        ],
      },
    },
    {
      from: 'bridge', to: 'vault', kind: 'ok', title: 'The vault pays', chip: 'release 10 ETH',
      payload: 'withdrawalId = n',
      detail: 'The quorum check passes and the vault releases 10 ETH to the user. Funds out match a real request.',
      after: { drained: 10 },
      badge: { actor: 'bridge', text: 'quorum: 5 of 9 ✓', tone: 'ok' },
      tech: {
        rows: [
          { k: 'released', v: '10 ETH → user', tone: 'ok' },
          { k: 'backed by a real burn', v: '10 of 10 ETH', tone: 'ok' },
        ],
      },
    },
    {
      from: 'atk', to: 'sm', kind: 'bad', title: 'A foothold', chip: 'fake job offer',
      payload: 'phishing → malware',
      detail: 'A targeted phish, reported as a fake job offer with a malicious document, gives the attacker a foothold on Sky Mavis systems. Nothing on-chain has changed yet.',
      tech: {
        call: 'off-chain: spear-phishing → malware on an engineer’s machine → lateral movement',
        rows: [
          { k: 'layer', v: 'people and endpoints, not smart contracts', tone: 'warn' },
          { k: 'on-chain trace', v: 'none', tone: 'warn' },
          { k: 'audit scope', v: 'a contract audit would not have seen this', tone: 'warn' },
        ],
      },
    },
    {
      from: 'sm', to: 'atk', kind: 'bad', title: 'Four validator keys', chip: '4 of 9 keys',
      payload: 'sigs[0..3] reachable',
      detail: 'All four Sky Mavis validators were run by the same company, so one breach reaches four signing keys at once. The attacker is one signature short.',
      badge: { actor: 'sm', text: '4 keys under attacker control', tone: 'bad' },
      tech: {
        rows: [
          { k: 'keys now controlled', v: '4 of 9', tone: 'bad' },
          { k: 'threshold', v: '5', },
          { k: 'still needed', v: '1 more signature', tone: 'warn' },
          { k: 'assumption broken', v: '“validators fail independently”', tone: 'bad' },
        ],
      },
    },
    {
      from: 'atk', to: 'dao', kind: 'bad', title: 'The fifth signature', chip: 'sign via allowlist',
      payload: 'Sky Mavis RPC → DAO node',
      blockable: true,
      blockedText: 'Refused. The DAO validator no longer signs for Sky Mavis, so the attacker holds only 4 of the 5 signatures needed and the quorum is never reached.',
      detail: 'In November 2021 the Axie DAO validator allowed Sky Mavis to request signatures through a gas-free RPC. The permission was never revoked, so the attacker, now inside Sky Mavis, could ask the DAO validator for its signature.',
      badge: { actor: 'dao', text: 'signed for Sky Mavis (stale grant)', tone: 'bad' },
      tech: {
        call: 'GasFreeRPC → AxieDAO.signWithdrawal(request)  // allowlist: SKY_MAVIS',
        rows: [
          { k: 'allowlist entry', v: 'SKY_MAVIS (added Nov 2021, never removed)', tone: 'bad' },
          { k: 'requester', v: 'compromised Sky Mavis node', tone: 'bad' },
          { k: 'DAO signature', v: 'issued', tone: 'bad' },
          { k: 'signatures held', v: '5 of 9', tone: 'bad' },
        ],
        checks: [
          { label: 'request comes from an allowlisted requester', pass: true },
          { label: 'allowlist grant is still needed and reviewed', pass: false, skipped: true },
          { label: 'withdrawal matches a real burn on Ronin', pass: false, skipped: true },
        ],
      },
      techBlocked: {
        call: 'GasFreeRPC → AxieDAO.signWithdrawal(request)  // grant revoked',
        rows: [
          { k: 'allowlist entry', v: 'none', tone: 'ok' },
          { k: 'DAO signature', v: 'refused', tone: 'ok' },
          { k: 'signatures held', v: '4 of 9  (threshold 5)', tone: 'ok' },
        ],
        checks: [{ label: 'request comes from an allowlisted requester', pass: false }],
      },
    },
    {
      from: 'atk', to: 'bridge', kind: 'bad', title: 'Forged withdrawals', chip: '173,600 ETH',
      payload: '5 valid signatures',
      detail: 'With 5 genuine signatures the attacker submits two withdrawals: 173,600 ETH and 25.5M USDC. The contract does exactly what it was built to do.',
      badge: { actor: 'bridge', text: 'quorum: 5 of 9 ✓ (forged intent)', tone: 'bad' },
      tech: {
        call: 'withdrawERC20For(id, attacker, ETH, 173_600e18, sigs[0..4])',
        rows: [
          { k: 'signatures', v: '5, all cryptographically valid', tone: 'bad' },
          { k: 'burn on Ronin', v: 'none exists for this withdrawal', tone: 'bad' },
          { k: 'contract verdict', v: 'valid: the code cannot see intent', tone: 'bad' },
        ],
        checks: [
          { label: 'each signature recovers to a validator', pass: true },
          { label: 'signers are distinct', pass: true },
          { label: 'valid signers ≥ threshold (5)', pass: true },
          { label: 'a real burn exists for this withdrawal', pass: false, skipped: true },
        ],
      },
    },
    {
      from: 'vault', to: 'atk', kind: 'bad', title: 'The vault empties', chip: '173,600 ETH + 25.5M USDC', impact: true,
      payload: '≈ $625M',
      detail: 'The vault pays both withdrawals. The attacker now holds the funds, and there is no alert, no pause and no one watching the outflow.',
      after: { drained: 173610 },
      badge: { actor: 'vault', text: 'drained, no alarm', tone: 'bad' },
      tech: {
        rows: [
          { k: 'paid out', v: '173,600 ETH + 25.5M USDC', tone: 'bad' },
          { k: 'meter (ETH only)', v: '173,610 paid, 10 authorised', tone: 'bad' },
          { k: 'outflow alert', v: 'none configured', tone: 'bad' },
        ],
      },
    },
    {
      from: 'user', to: 'bridge', kind: 'ok', title: 'Six days later', chip: 'withdraw 5,000 ETH',
      payload: 'fails: no liquidity',
      detail: 'A user tries to withdraw 5,000 ETH and the bridge cannot pay. That failure, not monitoring, is how the theft was discovered, on March 29.',
      tech: {
        rows: [
          { k: 'time from theft to discovery', v: '6 days', tone: 'bad' },
          { k: 'how it was found', v: 'a user complaint', tone: 'bad' },
          { k: 'what would have caught it', v: 'an outflow alert on day zero', tone: 'warn' },
        ],
      },
    },
  ],
  meters: [
    { id: 'authorised', label: 'Withdrawals backed by a real burn (ETH)', start: 0 },
    { id: 'drained', label: 'Paid out by the vault (ETH)', start: 0 },
  ],
  status: (m) =>
    m.drained - m.authorised > 0.5
      ? { tone: 'bad', text: `${Math.round(m.drained - m.authorised).toLocaleString()} ETH paid out with no real burn behind it` }
      : m.authorised > 0
        ? { tone: 'ok', text: 'Every payout matches a real withdrawal' }
        : { tone: 'idle', text: 'Bridge idle' },
  invariant: {
    name: 'Payout matches a real burn',
    expr: 'Σ vault payouts  ≤  Σ assets burned on Ronin by users',
    note: 'Signatures are only evidence. The property that matters is that value leaves the vault only for value that really entered the withdrawal path.',
    holds: (m) => m.drained <= m.authorised + 0.5,
  },
  code: {
    title: 'Ronin bridge and validator policy (simplified)',
    lines: [
      { n: 1, code: 'uint256 public threshold = 5;                  // 5 of 9 validators must sign' },
      { n: 2, code: 'address[] public validators;                   // 9 keys, 4 of them run by Sky Mavis' },
      { n: 3, code: 'function verifySignatures(bytes32 h, bytes[] sigs) view returns (bool) {', note: 'This is just the function signature.' },
      { n: 4, code: '    uint256 n; address last;', note: 'Local variables are fine.' },
      { n: 5, code: '    for (uint i = 0; i < sigs.length; i++) {', note: 'Looping over signatures is fine.' },
      { n: 6, code: '        address s = ecrecover(h, sigs[i]);', note: 'Recovering the signer is correct.' },
      { n: 7, code: '        if (isValidator[s] && s > last) { n++; last = s; }', note: 'Requiring distinct valid validators is correct. This is the logic a contract audit covers.' },
      { n: 8, code: '    }', note: 'Nothing wrong here.' },
      { n: 9, code: '    return n >= threshold;', note: 'The comparison is correct. It counts keys, not independent parties.' },
      { n: 10, code: '}', note: 'Nothing wrong here.' },
      { n: 11, code: '// axie-dao validator policy (off-chain, Nov 2021)', note: 'Comments do not run, so they cannot be the bug.' },
      { n: 12, code: 'if (request.from == SKY_MAVIS_GAS_FREE_RPC) return sign(request);   // temporary, never revoked' },
    ],
    vulnerable: [1, 2, 12],
    hint: 'The Solidity is correct. Ask who really controls the keys, and which permission should have expired.',
    explain:
      'verifySignatures counts valid keys, and that is all a contract can do. The weakness is in the trust model: 4 of the 9 keys sat with one operator, and a temporary signing permission left the fifth reachable through that same operator. The quorum looked like “5 independent parties” and was really “1 company”.',
  },
  bench: {
    title: 'Quorum bench',
    intro: 'Set how the validator set is run and how big the quorum is, then see what one breached operator can do.',
    controls: [
      {
        id: 'keys', label: 'Validator keys held by one operator', initial: '4',
        options: [{ v: '1', label: '1 of 9' }, { v: '2', label: '2 of 9' }, { v: '4', label: '4 of 9' }],
      },
      {
        id: 'grant', label: 'Stale signing grant to that operator', initial: 'yes',
        options: [{ v: 'yes', label: 'Still active' }, { v: 'no', label: 'Revoked' }],
      },
      {
        id: 'thr', label: 'Quorum threshold', initial: '5',
        options: [{ v: '5', label: '5 of 9' }, { v: '6', label: '6 of 9' }, { v: '8', label: '8 of 11' }],
      },
    ],
    run: (v) => {
      const held = parseInt(v.keys, 10);
      const grant = v.grant === 'yes' ? 1 : 0;
      const thr = parseInt(v.thr, 10);
      const reach = held + grant;
      const set = v.thr === '8' ? 11 : 9;
      const rows = [
        { k: 'validator set', v: `${set} keys` },
        { k: 'keys held by the breached operator', v: String(held), tone: held >= 4 ? ('bad' as const) : ('warn' as const) },
        { k: 'extra key via stale grant', v: String(grant), tone: grant ? ('bad' as const) : ('ok' as const) },
        { k: 'signatures the attacker can obtain', v: String(reach), tone: reach >= thr ? ('bad' as const) : ('ok' as const) },
        { k: 'threshold', v: String(thr) },
      ];
      if (reach >= thr) {
        return {
          rows,
          verdict: { tone: 'bad', text: `Quorum reached (${reach} ≥ ${thr}). The contract accepts forged withdrawals as valid.` },
        };
      }
      return {
        rows,
        verdict: { tone: 'ok', text: `Quorum out of reach (${reach} < ${thr}). One breach is not enough to move funds.` },
      };
    },
  },
  fixes: [
    {
      id: 'audit', correct: false, title: 'Audit the Solidity signature verification again',
      body: 'Review verifySignatures for bugs.',
      why: 'The contract did exactly what it was written to do, and its checks were correct. The failure was key custody and a stale permission, which a code audit cannot see.',
    },
    {
      id: 'cap', correct: false, title: 'Add a daily withdrawal cap',
      body: 'Limit how much the vault can release per day.',
      why: 'A cap would have shrunk the loss and is a good extra layer, but the attacker would still hold a working quorum. It is not the root fix.',
    },
    {
      id: 'quorum', correct: true, title: 'Make the quorum genuinely independent',
      body: 'Spread validator keys across separate operators and infrastructure, revoke stale delegations, and raise the threshold.',
      why: 'Compromising one party must not reach the threshold. Independent custody plus revoked grants removes the single point of failure that the 5-of-9 number hid.',
    },
  ],
  deepDive: [
    {
      title: 'A multisig is only as strong as its independence',
      body: 'Five of nine sounds like “an attacker must breach five separate organisations”. Counting keys instead of controlling parties hides the real number: with four keys under one operator, the attacker needs to compromise one operator plus one more key.',
      code: 'advertised security : 5 of 9 independent parties\neffective security  : 1 operator (4 keys) + 1 stale grant (1 key)',
    },
    {
      title: 'The stale grant',
      body: 'Temporary operational shortcuts are a classic source of silent risk. The DAO validator’s allowlist entry for Sky Mavis solved a load problem in November 2021 and then simply remained. Nothing in the contract could notice, because the check lived in an off-chain signing policy.',
      code: '// off-chain signing policy, simplified\nif (request.from == SKY_MAVIS_GAS_FREE_RPC)\n    return sign(request);   // no expiry, no review, no burn check',
    },
    {
      title: 'Signatures are evidence, not intent',
      body: 'A contract can verify that five validators signed. It cannot know whether the withdrawal matches a real burn on Ronin. A validator that signs without independently checking the source chain turns a valid-looking signature into a rubber stamp.',
    },
    {
      title: 'Six days of silence',
      body: 'The two withdrawals were large, rare and went to a new address, all easy to alert on. With no outflow monitoring the first signal was a user who could not withdraw. A pause switch tied to an outflow alert could have stopped the second transfer, or the lingering exposure, within minutes.',
    },
    {
      title: 'What changed afterwards',
      body: 'The bridge was relaunched with a larger validator set and a higher threshold, with more independent operators and additional monitoring. The design lesson is the combination: more keys alone would not help if they share a failure domain.',
    },
  ],
  detect: [
    'Withdrawals with no matching burn event on the source chain.',
    'A single withdrawal far above the recent norm, especially to a first-seen address.',
    'Outflow rate alerts with an automatic pause.',
    'Review and expiry of every signing allowlist and delegation.',
  ],
  lessons: [
    'Count independent parties, not keys. A quorum that shares a failure domain is a single point of failure.',
    'Temporary permissions need an expiry date and an owner, or they become permanent.',
    'Signatures prove who signed, not that the withdrawal is real. Validators must verify the source chain.',
    'Monitor outflows. Six days is a long time for $625M to sit unnoticed.',
  ],
  sources: 'Based on Sky Mavis’s post-mortem and public blockchain analyses of the Ronin bridge incident.',
};
