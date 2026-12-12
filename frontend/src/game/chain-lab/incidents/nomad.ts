import type { Mission } from '../types';

export const nomad: Mission = {
  id: 'nomad',
  title: 'Nomad',
  chain: 'Optimistic bridge · Ethereum',
  date: 'Aug 1, 2022',
  loss: '~$190M',
  difficulty: 'Intermediate',
  vulnClass: 'Unsafe default value / bad initialization',
  tagline: 'A trusted root of zero made every message look valid.',
  story: [
    'Nomad is an optimistic bridge. An Updater signs a Merkle root that commits to a batch of cross-chain messages. After a short fraud window, anyone can call process() on the Replica contract with a message, and the bridge pays out if that message was proven under an accepted root.',
    'In a routine upgrade in June 2022 the Replica was initialised with a committed root of 0x00, and that root was marked as already confirmed. In Solidity, an unset mapping entry is also 0x00, so every message that was never proven looked proven.',
    'On August 1, 2022 an attacker noticed. The exploit needed no exploit code: copy a successful transaction, change the recipient to your own address, send it. Hundreds of copycats did exactly that until the vault was empty.',
  ],
  facts: [
    { k: 'Lost', v: 'About $190M; some later returned' },
    { k: 'Root cause', v: 'Root 0x00 accepted, default mapping value is 0x00' },
    { k: 'Skill needed', v: 'Copy, paste, change one address' },
  ],
  watchFor: [
    'Compare the honest process() call with the forged one: what is the root it looks up?',
    'Open the inspector on the forged step and read messages[hash].',
    'The Updater never signs anything for the attacker’s message.',
    'Watch the balance sheet: tokens released versus tokens backed by a proof.',
  ],
  actors: [
    { id: 'user', label: 'Honest user', sub: 'bridges tokens', pos: [-7.2, -0.6, 1.8], kind: 'core', hue: 'gold' },
    { id: 'upd', label: 'Updater + watchers', sub: 'sign and guard Merkle roots', pos: [-1.0, 4.6, -3.4], kind: 'swarm', hue: 'violet' },
    { id: 'rep', label: 'Replica.process()', sub: 'proves, then releases', pos: [2.2, 0, 0], kind: 'gate', hue: 'violet' },
    { id: 'vault', label: 'Token vault', sub: 'locked collateral', pos: [7.4, 0, 0], kind: 'core', hue: 'mint' },
    { id: 'atk', label: 'First attacker', pos: [2.4, 1.6, 5], kind: 'shard', hue: 'ember' },
    { id: 'crowd', label: 'Copycats', sub: 'hundreds of wallets', pos: [-3.4, -1.4, -4.5], kind: 'shard', hue: 'ember' },
  ],
  steps: [
    {
      from: 'user', to: 'upd', kind: 'ok', title: 'A real transfer', chip: 'message m1',
      payload: 'dest = Ethereum',
      detail: 'A user bridges 5 tokens. The home chain queues a message and the Updater signs a Merkle root that includes it.',
      tech: {
        call: 'Home.dispatch(destinationDomain, recipient, body)',
        rows: [
          { k: 'message hash', v: 'h1 = keccak256(m1)' },
          { k: 'Merkle root', v: 'R1 (commits to m1)' },
          { k: 'Updater signature', v: 'over (oldRoot → R1)', tone: 'ok' },
        ],
      },
    },
    {
      from: 'upd', to: 'rep', kind: 'sig', title: 'Root committed', chip: 'update(R1)',
      payload: 'confirmAt[R1] = now + 30m',
      detail: 'The Replica stores the new root with a confirmation time. During the fraud window watchers can object. After it, the root is acceptable.',
      tech: {
        call: 'Replica.update(oldRoot, newRoot, signature)',
        rows: [
          { k: 'confirmAt[R1]', v: 'block.timestamp + optimisticSeconds' },
          { k: 'fraud window', v: 'watchers may object before confirmAt', tone: 'ok' },
          { k: 'later', v: 'prove(h1, proof) sets messages[h1] = R1', tone: 'ok' },
        ],
        checks: [
          { label: 'Updater signature valid', pass: true },
          { label: 'oldRoot == committedRoot', pass: true },
        ],
      },
    },
    {
      from: 'rep', to: 'vault', kind: 'ok', title: 'Honest process()', chip: 'release 5',
      payload: 'messages[h1] = R1',
      detail: 'A relayer submits m1. The Replica looks up the root it was proven under, confirms the fraud window is over, and the vault releases 5 tokens.',
      after: { proven: 5, withdrawn: 5 },
      badge: { actor: 'rep', text: 'messages[h1] = R1', tone: 'ok' },
      tech: {
        call: 'Replica.process(m1)',
        rows: [
          { k: 'messages[h1]', v: 'R1  (set by prove())', tone: 'ok' },
          { k: 'confirmAt[R1]', v: 'passed', tone: 'ok' },
          { k: 'released', v: '5 tokens → recipient', tone: 'ok' },
        ],
        checks: [
          { label: 'destination == localDomain', pass: true },
          { label: 'acceptableRoot(messages[h1] = R1)', pass: true },
          { label: 'message not already processed', pass: true },
        ],
      },
    },
    {
      from: 'atk', to: 'rep', kind: 'bad', title: 'A message nobody proved', chip: 'process(fake msg)',
      payload: 'messages[h2] = 0x00…00',
      blockable: true,
      blockedText: 'Rejected. messages[hash] is the zero root, and 0x00 was never confirmed, so acceptableRoot returns false and process() reverts with “!proven”.',
      detail: 'The attacker calls process() with a message that was never proven. Its entry in the messages mapping is the default zero value. A sound bridge treats zero as “unknown”. Nomad treated it as a confirmed root.',
      badge: { actor: 'rep', text: 'confirmAt[0x00] = 1', tone: 'bad' },
      tech: {
        call: 'Replica.process(fakeMessage)  // pays 100 tokens to the attacker',
        rows: [
          { k: 'messages[h2]', v: '0x00…00  (never proven: the mapping default)', tone: 'bad' },
          { k: 'confirmAt[0x00]', v: '1  (set by initialize in the upgrade)', tone: 'bad' },
          { k: 'acceptableRoot(0x00)', v: 'block.timestamp ≥ 1  →  true', tone: 'bad' },
          { k: 'Updater signature', v: 'none, and none needed', tone: 'bad' },
        ],
        checks: [
          { label: 'destination == localDomain', pass: true },
          { label: 'messages[h2] was proven by a real root', pass: false, skipped: true },
          { label: 'acceptableRoot(messages[h2])', pass: true },
          { label: 'message not already processed', pass: true },
        ],
      },
      techBlocked: {
        call: 'Replica.process(fakeMessage)  // patched',
        rows: [
          { k: 'messages[h2]', v: '0x00…00', tone: 'bad' },
          { k: 'confirmAt[0x00]', v: '0  (zero root is never confirmed)', tone: 'ok' },
          { k: 'acceptableRoot(0x00)', v: 'false', tone: 'ok' },
          { k: 'result', v: 'revert "!proven"', tone: 'ok' },
        ],
        checks: [
          { label: 'destination == localDomain', pass: true },
          { label: 'acceptableRoot(messages[h2])', pass: false },
        ],
      },
    },
    {
      from: 'rep', to: 'vault', kind: 'bad', title: 'The vault pays', chip: 'release 100', impact: true,
      payload: 'no proof, no signature',
      detail: 'The Replica believes the message is proven and tells the vault to release the tokens. 100 leave the vault for a message nobody ever signed.',
      after: { withdrawn: 105 },
      badge: { actor: 'vault', text: '−100 with no proof', tone: 'bad' },
      tech: {
        call: 'BridgeRouter.handle(origin, nonce, sender, body)',
        rows: [
          { k: 'amount', v: '100 tokens', tone: 'bad' },
          { k: 'recipient', v: 'attacker address (a field inside the message body)', tone: 'bad' },
          { k: 'backed by a proof', v: '0 of 100', tone: 'bad' },
        ],
        checks: [
          { label: 'caller is the Replica', pass: true },
          { label: 'withdrawal backed by a proven message', pass: false, skipped: true },
        ],
      },
    },
    {
      from: 'vault', to: 'atk', kind: 'bad', title: 'Tokens leave', chip: '100 tokens',
      payload: 'transfer → attacker',
      detail: 'The attacker holds 100 tokens. The transaction looked successful and anyone could read its calldata on-chain.',
      tech: {
        rows: [
          { k: 'attacker received', v: '100 tokens', tone: 'bad' },
          { k: 'calldata', v: 'public, readable in any block explorer', tone: 'warn' },
        ],
      },
    },
    {
      from: 'crowd', to: 'rep', kind: 'bad', title: 'Copy, paste, change the address', chip: 'same calldata',
      payload: 'recipient = 0xMe…',
      detail: 'Anyone could read the first transaction, swap the recipient address for their own, and resend it. A different recipient makes a different message hash, but every hash maps to the same zero root.',
      badge: { actor: 'crowd', text: 'no hacking skills needed', tone: 'warn' },
      tech: {
        call: 'Replica.process(sameMessage{ recipient: 0xCopycat })',
        rows: [
          { k: 'edit made', v: 'recipient address only', tone: 'warn' },
          { k: 'new message hash', v: 'h3 ≠ h2, and messages[h3] = 0x00 too', tone: 'bad' },
          { k: 'wallets doing this', v: 'hundreds', tone: 'bad' },
        ],
        checks: [
          { label: 'messages[h3] was proven by a real root', pass: false, skipped: true },
          { label: 'acceptableRoot(messages[h3])', pass: true },
        ],
      },
    },
    {
      from: 'rep', to: 'vault', kind: 'bad', title: 'A free-for-all', chip: 'release 5,000', impact: true,
      payload: 'vault → copycats',
      detail: 'Every copy succeeds. The vault is emptied in a few hours, with the loss spread over hundreds of wallets. Some were whitehats trying to secure funds, which made recovery possible later.',
      after: { withdrawn: 5005 },
      badge: { actor: 'vault', text: 'drained', tone: 'bad' },
      tech: {
        call: 'BridgeRouter.handle(…) × hundreds',
        rows: [
          { k: 'tokens released (illustrative)', v: '5,005', tone: 'bad' },
          { k: 'tokens backed by a proof', v: '5', tone: 'ok' },
          { k: 'the invariant', v: 'violated on the first forged call and never restored', tone: 'bad' },
        ],
      },
    },
  ],
  meters: [
    { id: 'proven', label: 'Tokens backed by a proof', start: 0 },
    { id: 'withdrawn', label: 'Tokens released by the vault', start: 0 },
  ],
  status: (m) =>
    m.withdrawn - m.proven > 0.5
      ? { tone: 'bad', text: `${Math.round(m.withdrawn - m.proven).toLocaleString()} tokens released with no proof` }
      : m.proven > 0
        ? { tone: 'ok', text: 'Every release is backed by a proof' }
        : { tone: 'idle', text: 'Bridge idle' },
  invariant: {
    name: 'No release without a proof',
    expr: 'Σ tokens released  ≤  Σ amounts in messages proven under a confirmed root',
    note: 'The vault may only pay what a confirmed, Updater-signed root actually commits to.',
    holds: (m) => m.withdrawn <= m.proven + 0.5,
  },
  code: {
    title: 'Replica.sol (simplified)',
    lines: [
      { n: 1, code: 'function initialize(bytes32 _committedRoot, uint256 _optimisticSeconds) public initializer {', note: 'This is just the function signature.' },
      { n: 2, code: '    committedRoot = _committedRoot;', note: 'Storing the root is fine.' },
      { n: 3, code: '    confirmAt[_committedRoot] = 1;     // "already confirmed"' },
      { n: 4, code: '    optimisticSeconds = _optimisticSeconds;', note: 'Setting the fraud window is fine.' },
      { n: 5, code: '}', note: 'Nothing wrong here.' },
      { n: 6, code: 'function acceptableRoot(bytes32 _root) public view returns (bool) {', note: 'This is just the function signature.' },
      { n: 7, code: '    uint256 _time = confirmAt[_root];', note: 'Reading a confirmation time is fine.' },
      { n: 8, code: '    if (_time == 0) return false;', note: 'This is the guard that should have rejected unknown roots. It only works if 0x00 was never confirmed.' },
      { n: 9, code: '    return block.timestamp >= _time;', note: 'Comparing against the clock is fine.' },
      { n: 10, code: '}', note: 'Nothing wrong here.' },
      { n: 11, code: 'function process(bytes memory _message) public returns (bool) {', note: 'This is just the function signature.' },
      { n: 12, code: '    bytes32 _hash = keccak256(_message);', note: 'Hashing the message is fine.' },
      { n: 13, code: '    require(acceptableRoot(messages[_hash]), "!proven");   // 0x00 if never proven' },
      { n: 14, code: '    messages[_hash] = LEGACY_STATUS_PROCESSED;', note: 'Marking a message processed is correct.' },
      { n: 15, code: '    return handle(_message);', note: 'Handing off to the router is fine once the proof check can be trusted.' },
      { n: 16, code: '}', note: 'Nothing wrong here.' },
    ],
    vulnerable: [3, 13],
    hint: 'What does messages[_hash] return for a message nobody proved, and what did initialize mark as confirmed?',
    explain:
      'Line 3 marks the committed root as confirmed, and the upgrade passed 0x00 as that root. Line 13 then reads messages[_hash], which is 0x00 for any message that was never proven, and asks acceptableRoot about it. The two together turn “unknown” into “confirmed”.',
  },
  bench: {
    title: 'Zero-root bench',
    intro: 'Set what initialize confirmed and whether the message was ever proven, then call process() on a message worth 100 tokens.',
    controls: [
      {
        id: 'init', label: 'initialize() confirmed root', initial: 'zero',
        options: [{ v: 'zero', label: '0x00 (the upgrade)' }, { v: 'real', label: 'A real Updater-signed root' }],
      },
      {
        id: 'proof', label: 'Message was proven', initial: 'no',
        options: [{ v: 'no', label: 'No, never proven' }, { v: 'yes', label: 'Yes, under a real root' }],
      },
      {
        id: 'zeroGuard', label: 'process() rejects a zero root', initial: 'off',
        options: [{ v: 'off', label: 'No (original)' }, { v: 'on', label: 'Yes (patched)' }],
      },
    ],
    run: (v) => {
      const proven = v.proof === 'yes';
      const slot = proven ? 'R1 (real root)' : '0x00…00 (mapping default)';
      const confirmed0 = v.init === 'zero';
      const guard = v.zeroGuard === 'on';
      const rows = [
        { k: 'messages[hash]', v: slot, tone: proven ? ('ok' as const) : ('warn' as const) },
        { k: 'confirmAt[0x00]', v: confirmed0 ? '1' : '0', tone: confirmed0 ? ('bad' as const) : ('ok' as const) },
        { k: 'zero-root guard', v: guard ? 'enabled' : 'disabled', tone: guard ? ('ok' as const) : ('warn' as const) },
      ];
      if (proven) {
        return {
          rows: [...rows, { k: 'acceptableRoot', v: 'true (R1 confirmed after its fraud window)', tone: 'ok' as const }],
          verdict: { tone: 'ok', text: 'Released. This is the honest path: a real proof under a real root.' },
        };
      }
      if (guard) {
        return {
          rows: [...rows, { k: 'result', v: 'revert "!proven"', tone: 'ok' as const }],
          verdict: { tone: 'ok', text: 'Rejected. An unproven message is never treated as proven, whatever confirmAt[0x00] holds.' },
        };
      }
      if (confirmed0) {
        return {
          rows: [...rows, { k: 'acceptableRoot(0x00)', v: 'true', tone: 'bad' as const }],
          verdict: { tone: 'bad', text: '100 tokens released with no proof. Anyone can repeat this with any recipient.' },
        };
      }
      return {
        rows: [...rows, { k: 'acceptableRoot(0x00)', v: 'false (confirmAt is 0)', tone: 'ok' as const }],
        verdict: { tone: 'ok', text: 'Rejected. With zero never confirmed, the default value fails the check.' },
      };
    },
  },
  fixes: [
    {
      id: 'allow', correct: false, title: 'Only allow approved relayers to call process()',
      body: 'Restrict who can submit messages.',
      why: 'Permissionless relaying is a design goal of optimistic bridges, and a captured or colluding relayer could still submit unproven messages. The bug is what the Replica accepts, not who sends it.',
    },
    {
      id: 'zero', correct: true, title: 'Never treat the zero root as confirmed',
      body: 'Refuse to initialise with 0x00 and require messages[hash] != 0x00 (or confirmAt[0x00] == 0) before acceptableRoot is consulted.',
      why: 'An unknown message must fail. Rejecting zero makes the mapping default safe, and also protects any future upgrade that repeats the mistake.',
    },
    {
      id: 'more', correct: false, title: 'Add more watchers and a longer fraud window',
      body: 'Give watchers more time to object.',
      why: 'The fraud window protects against a bad Updater root. Here no root was involved at all, so a longer window only delays the same free withdrawals.',
    },
  ],
  deepDive: [
    {
      title: 'How an optimistic bridge decides a message is real',
      body: 'The Updater commits Merkle roots. A message is proven by a Merkle proof against a root, and the Replica stores which root each message was proven under in messages[hash]. A root becomes acceptable only after its confirmation time, so watchers can object to a bad root first. Everything hangs on one lookup: “which root did this message prove under?”',
      code: 'messages[hash]        = root it was proven under\nconfirmAt[root]       = time that root becomes acceptable\nacceptable(message)   = confirmAt[messages[hash]] != 0\n                        && now >= confirmAt[messages[hash]]',
    },
    {
      title: 'Solidity has no “not found”',
      body: 'Reading a mapping key that was never written returns the type’s zero value rather than an error. For bytes32 that is 0x00…00. So messages[hash] for an unproven message is a perfectly ordinary-looking root, namely zero. If zero is ever a valid answer to “is this root confirmed?”, every unknown input is silently accepted.',
      code: 'mapping(bytes32 => bytes32) messages;\nbytes32 r = messages[anything];   // 0x00…00, no revert, no flag',
    },
    {
      title: 'How zero got confirmed',
      body: 'The June 2022 upgrade called initialize with a committed root of 0x00, and initialize writes confirmAt[committedRoot] = 1 so the first root is usable immediately. Result: confirmAt[0x00] = 1, which acceptableRoot reads as “confirmed in the distant past”. Nothing in the contract’s tests asserted that zero is never acceptable.',
      code: 'initialize(_committedRoot = 0x00…00, …)\n  → confirmAt[0x00…00] = 1\nacceptableRoot(0x00…00)\n  → _time = 1, now ≥ 1  →  true',
    },
    {
      title: 'Why it spread so fast',
      body: 'The forged messages carried no signatures and no proofs, only a recipient and an amount, and the calldata of a working attack is public. Changing the recipient address was the whole “exploit”. There was no bottleneck of skill, only of gas, which is why the loss was spread across hundreds of wallets rather than one attacker.',
    },
  ],
  detect: [
    'Any process() call whose messages[hash] is 0x00 (should be impossible in a healthy deployment).',
    'Withdrawals with no matching prove() event earlier in the chain of events.',
    'A burst of near-identical calldata from many new addresses, differing only in the recipient.',
    'Vault outflow rate far above the trailing average (an automatic pause would have capped the loss).',
  ],
  lessons: [
    'An unset value is a value. Make sure the default (zero) can never be a valid answer to a security question.',
    'Upgrades and initialisers are part of the attack surface. Test the post-upgrade state, not just the new code.',
    'Write tests that assert what must never be true: “acceptableRoot(0x00) is false”.',
    'A public, copyable exploit turns one attacker into hundreds. Pause switches and outflow limits buy time.',
  ],
  sources: 'Based on Nomad’s public post-mortem and third-party analyses of the Replica contract. Amounts in the replay are illustrative.',
};
