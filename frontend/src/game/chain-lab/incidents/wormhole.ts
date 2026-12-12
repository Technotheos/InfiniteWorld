import type { Mission } from '../types';

export const wormhole: Mission = {
  id: 'wormhole',
  title: 'Wormhole',
  chain: 'Ethereum ↔ Solana',
  date: 'Feb 2, 2022',
  loss: '~$320M',
  difficulty: 'Intermediate',
  vulnClass: 'Missing account validation',
  tagline: 'A forged signature check mints 120,000 wETH from nothing.',
  story: [
    'Wormhole is a bridge. You lock ETH on Ethereum, a group of guardians signs a message saying so, and Solana mints the same amount of wrapped ETH (wETH).',
    'On February 2, 2022, an attacker convinced the Solana program that the guardians had approved a deposit that never happened, then minted 120,000 wETH. Wormhole’s backer, Jump Trading, replaced the missing ETH.',
    'Replay the incident, open the wire inspector to see exactly which account the program trusted, then find the line and patch it.',
  ],
  facts: [
    { k: 'Stolen', v: '120,000 wETH, about $320M' },
    { k: 'Root cause', v: 'An account that was never checked' },
    { k: 'Outcome', v: 'Funds replaced by the backer' },
  ],
  watchFor: [
    'Follow the violet packet: the guardians sign, the gate verifies.',
    'Watch the balance sheet: ETH locked versus wETH minted.',
    'Open the inspector on the forgery step and read which account was passed in.',
    'The red packet never passes through the guardians.',
  ],
  actors: [
    { id: 'eth', label: 'Ethereum vault', sub: 'locks real ETH', pos: [-7, 0, 0], kind: 'core', hue: 'gold' },
    { id: 'guard', label: 'Guardians', sub: 'sign deposit messages', pos: [-2.6, 2.4, -3], kind: 'swarm', hue: 'violet' },
    { id: 'gate', label: 'verify_signatures', sub: 'Solana program', pos: [2.4, 0, 0], kind: 'gate', hue: 'violet' },
    { id: 'mint', label: 'wETH mint', sub: 'Solana', pos: [7, 0, 0], kind: 'core', hue: 'mint' },
    { id: 'atk', label: 'Attacker', pos: [0.8, 1.4, 5], kind: 'shard', hue: 'ember' },
  ],
  steps: [
    {
      from: 'eth', to: 'guard', kind: 'ok', title: 'A real deposit', chip: '1 ETH locked',
      payload: 'LogMessagePublished',
      detail: 'A user locks 1 ETH in the Ethereum vault. The guardians watch the vault and see the deposit.',
      after: { locked: 1 },
      tech: {
        call: 'TokenBridge.wrapAndTransferETH(recipientChain=Solana, recipient, nonce)',
        rows: [
          { k: 'msg.value', v: '1 ETH', tone: 'ok' },
          { k: 'event', v: 'LogMessagePublished(sequence = n, payload = transfer{1 ETH → Solana})' },
          { k: 'vault balance', v: '+1 ETH', tone: 'ok' },
        ],
      },
    },
    {
      from: 'guard', to: 'gate', kind: 'sig', title: 'Guardians sign', chip: 'signed message',
      payload: '13 of 19 sigs',
      detail: 'The guardians sign a message that says “1 ETH was locked”. Solana’s verify_signatures instruction checks those signatures.',
      tech: {
        call: 'Solana tx = [ secp256k1_program(sigs), core_bridge.verify_signatures(sigs) ]',
        rows: [
          { k: 'guardian set', v: '19 guardians, quorum 13' },
          { k: 'ix[0]', v: 'secp256k1 program verifies every signature natively', tone: 'ok' },
          { k: 'ix[1]', v: 'verify_signatures only confirms ix[0] really ran' },
        ],
        checks: [
          { label: 'ix_account is the real Instructions sysvar', pass: true },
          { label: 'prev.program_id == SECP256K1_PROGRAM', pass: true },
          { label: 'prev.data == encode(sigs)', pass: true },
        ],
      },
    },
    {
      from: 'gate', to: 'mint', kind: 'ok', title: 'Honest mint', chip: 'mint 1 wETH',
      payload: 'complete_wrapped',
      detail: 'The signatures check out, so Solana mints 1 wETH. One ETH locked, one wETH minted: the bridge is solvent.',
      after: { minted: 1 },
      badge: { actor: 'mint', text: '1 wETH ⇄ 1 ETH', tone: 'ok' },
      tech: {
        call: 'TokenBridge.complete_wrapped(vaa)',
        rows: [
          { k: 'signature_set.verified', v: 'true (earned)', tone: 'ok' },
          { k: 'amount', v: '1 wETH' },
          { k: 'wETH supply', v: '1', tone: 'ok' },
          { k: 'ETH locked', v: '1', tone: 'ok' },
        ],
        checks: [
          { label: 'VAA signature set is verified', pass: true },
          { label: 'VAA not already claimed', pass: true },
        ],
      },
    },
    {
      from: 'atk', to: 'gate', kind: 'bad', title: 'The forgery', chip: 'fake sysvar account',
      payload: 'accounts[1] = Atk…',
      blockable: true,
      blockedText: 'Rejected. The account passed in is not the real system Instructions account, so the call stops before any data is read.',
      detail: 'The attacker calls verify_signatures but passes their own account where the system Instructions account should be. The program never checks it, so fake data says “the signature check already ran”.',
      badge: { actor: 'gate', text: 'trusted a fake account', tone: 'bad' },
      tech: {
        call: 'verify_signatures(sigs)  // accounts: [payer, signature_set, instructions = ATTACKER, …]',
        rows: [
          { k: 'ix_account.key', v: 'AtkFake1111…  (attacker-owned)', tone: 'bad' },
          { k: 'expected key', v: 'Sysvar1nstructions1111111111111111111111111' },
          { k: 'ix_account.data', v: 'hand-written bytes that look like “secp256k1 ran”', tone: 'bad' },
          { k: 'secp256k1 ix in tx', v: 'absent: no signature was ever verified', tone: 'bad' },
        ],
        checks: [
          { label: 'ix_account is the real Instructions sysvar', pass: false, skipped: true },
          { label: 'prev.program_id == SECP256K1_PROGRAM', pass: true },
          { label: 'prev.data == encode(sigs)', pass: true },
        ],
      },
      techBlocked: {
        call: 'verify_signatures(sigs)  // patched: load_instruction_at_checked',
        rows: [
          { k: 'ix_account.key', v: 'AtkFake1111…', tone: 'bad' },
          { k: 'expected key', v: 'Sysvar1nstructions1111111111111111111111111' },
          { k: 'result', v: 'Err(UnsupportedSysvar): nothing is read', tone: 'ok' },
        ],
        checks: [{ label: 'ix_account is the real Instructions sysvar', pass: false }],
      },
    },
    {
      from: 'gate', to: 'mint', kind: 'bad', title: 'The mint obeys', chip: 'mint 120,000 wETH', impact: true,
      payload: 'signature_set ✓ (forged)',
      detail: 'The forged signature set now counts as verified. The attacker posts a message asking for 120,000 wETH and the mint authority obeys.',
      after: { minted: 120001 },
      badge: { actor: 'mint', text: '120,001 wETH vs 1 ETH', tone: 'bad' },
      tech: {
        call: 'TokenBridge.complete_wrapped(vaa{ amount: 120_000 wETH, recipient: attacker })',
        rows: [
          { k: 'signature_set.verified', v: 'true (but nothing was verified)', tone: 'bad' },
          { k: 'amount', v: '120,000 wETH', tone: 'bad' },
          { k: 'ETH locked for it', v: '0', tone: 'bad' },
        ],
        checks: [
          { label: 'VAA signature set is verified', pass: true },
          { label: 'VAA not already claimed', pass: true },
          { label: 'Backing exists on the source chain', pass: false, skipped: true },
        ],
      },
    },
    {
      from: 'mint', to: 'atk', kind: 'bad', title: 'Unbacked tokens', chip: '120,000 wETH',
      payload: 'ATA balance +120,000',
      detail: 'The attacker holds 120,000 wETH that is backed by nothing. Only 1 ETH is actually locked on Ethereum.',
      tech: {
        rows: [
          { k: 'attacker wETH', v: '120,000', tone: 'bad' },
          { k: 'ETH locked on Ethereum', v: '1', tone: 'ok' },
          { k: 'backing ratio', v: '1 / 120,001  (invariant needs ≥ 1)', tone: 'bad' },
        ],
      },
    },
  ],
  meters: [
    { id: 'locked', label: 'ETH locked on Ethereum', start: 0 },
    { id: 'minted', label: 'wETH minted on Solana', start: 0 },
  ],
  status: (m) =>
    m.minted - m.locked > 0.5
      ? { tone: 'bad', text: `${Math.round(m.minted - m.locked).toLocaleString()} wETH with no ETH behind it` }
      : m.locked > 0
        ? { tone: 'ok', text: 'Every wETH is backed by locked ETH' }
        : { tone: 'idle', text: 'Bridge idle' },
  invariant: {
    name: 'Full backing',
    expr: 'Σ wETH minted on Solana  ≤  Σ ETH locked on Ethereum',
    note: 'A lock-and-mint bridge is solvent only while every minted token has a locked token behind it.',
    holds: (m) => m.minted <= m.locked + 0.5,
  },
  code: {
    title: 'verify_signatures (simplified)',
    lines: [
      { n: 1, code: 'pub fn verify_signatures(ctx: Context<VerifySigs>, sigs: Vec<Sig>) -> Result<()> {', note: 'This is just the function signature.' },
      { n: 2, code: '    let ix_account = &ctx.accounts.instructions;   // chosen by the caller' },
      { n: 3, code: '    // Did a secp256k1 check run in the instruction just before this one?', note: 'Comments do not run, so they cannot be the bug.' },
      { n: 4, code: '    let idx  = load_current_index(ix_account);' },
      { n: 5, code: '    let prev = load_instruction_at(idx - 1, ix_account)?;' },
      { n: 6, code: '    require!(prev.program_id == SECP256K1_PROGRAM);', note: 'This check is fine, but it reads data from an account the attacker controls.' },
      { n: 7, code: '    require!(prev.data == encode(&sigs));', note: 'Also fine on its own. It trusts whatever prev contains.' },
      { n: 8, code: '    ctx.accounts.signature_set.mark_verified(&sigs);', note: 'Marking signatures verified is correct if the checks above can be trusted.' },
      { n: 9, code: '    Ok(())', note: 'Nothing wrong here.' },
      { n: 10, code: '}', note: 'Nothing wrong here.' },
    ],
    vulnerable: [2, 4, 5],
    hint: 'Ask where ix_account comes from, and what proves it is the real system account.',
    explain:
      'The program learns “what ran before me” from ix_account, but never checks that ix_account is the real Instructions sysvar. The attacker supplied their own account holding fake data saying the signature check had already happened.',
  },
  bench: {
    title: 'Account validation bench',
    intro: 'Choose which account the caller passes and whether the program validates its address, then run verify_signatures.',
    controls: [
      {
        id: 'acct', label: 'Account passed as `instructions`', initial: 'fake',
        options: [{ v: 'real', label: 'Real Instructions sysvar' }, { v: 'fake', label: 'Attacker-owned account' }],
      },
      {
        id: 'chk', label: 'Program validates the account key', initial: 'off',
        options: [{ v: 'off', label: 'No (load_instruction_at)' }, { v: 'on', label: 'Yes (load_instruction_at_checked)' }],
      },
    ],
    run: (v) => {
      const real = v.acct === 'real';
      const checked = v.chk === 'on';
      if (!real && checked) {
        return {
          rows: [
            { k: 'ix_account.key', v: 'AtkFake1111…', tone: 'bad' },
            { k: 'key == Sysvar1nstructions…', v: 'false', tone: 'bad' },
            { k: 'result', v: 'Err(UnsupportedSysvar) before any byte is parsed', tone: 'ok' },
          ],
          verdict: { tone: 'ok', text: 'Rejected. The forgery dies at the address check.' },
        };
      }
      if (!real) {
        return {
          rows: [
            { k: 'ix_account.key', v: 'AtkFake1111…  (never compared)', tone: 'bad' },
            { k: 'parsed prev.program_id', v: 'SECP256K1_PROGRAM  (written by the attacker)', tone: 'bad' },
            { k: 'real secp256k1 ix in tx', v: 'none', tone: 'bad' },
            { k: 'signature_set.verified', v: 'true', tone: 'bad' },
          ],
          verdict: { tone: 'bad', text: 'Forged signatures accepted. A 120,000 wETH mint is now possible.' },
        };
      }
      return {
        rows: [
          { k: 'ix_account.key', v: 'Sysvar1nstructions…', tone: 'ok' },
          { k: 'prev.program_id', v: 'SECP256K1_PROGRAM', tone: 'ok' },
          { k: 'real secp256k1 ix in tx', v: 'yes: 13 of 19 guardians verified natively', tone: 'ok' },
        ],
        verdict: { tone: 'ok', text: 'Genuine guardian signatures. The mint is backed.' },
      };
    },
  },
  fixes: [
    {
      id: 'cap', correct: false, title: 'Cap how much wETH can be minted per hour',
      body: 'Add a rate limit to the mint.',
      why: 'A rate limit would have shrunk the loss, but forged signatures would still be accepted. Useful as an extra layer, not the fix.',
    },
    {
      id: 'addr', correct: true, title: 'Check the account’s address',
      body: 'Require that the instructions account is the real system Instructions sysvar, or use the checked loader that does this for you.',
      why: 'Fake accounts are rejected before any data is read, which closes the hole at its root.',
    },
    {
      id: 'more', correct: false, title: 'Require more guardian signatures',
      body: 'Raise the number of signatures needed.',
      why: 'The signatures were never really checked. Asking for more of them changes nothing when the check itself can be bypassed.',
    },
  ],
  deepDive: [
    {
      title: 'Why the program reads a sysvar at all',
      body: 'Verifying 13 secp256k1 signatures inside a Solana program is expensive, so Wormhole let the runtime’s native secp256k1 program do it in a separate instruction of the same transaction. verify_signatures then only has to confirm that instruction really ran, and for that it reads the Instructions sysvar, which lists every instruction in the transaction.',
      code: 'tx.instructions = [\n  0: secp256k1_program(sigs)      // native, cheap, checks the maths\n  1: core_bridge.verify_signatures // “was ix 0 really that?”\n]',
    },
    {
      title: 'The deprecated loader trusts any account',
      body: 'Solana programs receive accounts from the caller. The older helper parses whichever account data you hand it and never asks whether that account is the real sysvar. The checked variant also asserts the account key equals the sysvar ID. One missing comparison turned “read the transaction” into “read whatever the attacker wrote”.',
      code: '// unsafe: parses attacker-chosen bytes\nlet prev = load_instruction_at(idx - 1, &ix_account.data.borrow())?;\n\n// safe: also asserts ix_account.key == sysvar::instructions::ID\nlet prev = load_instruction_at_checked(idx - 1, &ix_account)?;',
    },
    {
      title: 'From a fake sysvar to 120,000 wETH',
      body: 'With the check bypassed, the attacker created a signature set that read as verified, posted a message asking for 120,000 wETH through the normal path, and called complete_wrapped. Every later step was honest code obeying a corrupted precondition, which is why it is hard to spot by reading those later functions alone.',
    },
    {
      title: 'The invariant that would have caught it',
      body: 'wETH supply on Solana must never exceed ETH locked on Ethereum. A reconciliation job that compares the two every block would have flagged the mint immediately, because it is a plain inequality that does not need to understand the exploit.',
    },
  ],
  detect: [
    'Mint events with no matching lock event on the source chain inside the expected window.',
    'Wrapped supply exceeding locked collateral (reconcile every block).',
    'A single mint orders of magnitude above the recent median.',
  ],
  lessons: [
    'Treat every account a program receives as untrusted until its address and owner are verified.',
    'A helper that reads caller-supplied data is only as safe as the source you validated.',
    'Layer your defences: mint limits and monitoring shrink the blast radius when something slips through.',
    'Assert the system invariant (supply ≤ collateral) independently of the code path that is supposed to enforce it.',
  ],
  sources: 'Based on public post-mortems, including CertiK’s Wormhole incident analysis.',
};
