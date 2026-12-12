import type { Mission } from '../types';

export const aurora: Mission = {
  id: 'aurora',
  title: 'Aurora Rainbow Bridge',
  chain: 'Ethereum ↔ NEAR ↔ Aurora EVM',
  date: 'Reported Apr 26, 2022',
  loss: '$6M bounty',
  difficulty: 'Advanced',
  vulnClass: 'Context confusion (DELEGATECALL)',
  tagline: 'A DELEGATECALL tricks the bridge into paying twice.',
  story: [
    'Aurora is an EVM that runs on NEAR. To withdraw, a contract sends ETH to a built-in contract called ExitToNear. It writes a log, and the engine turns that log into a payout on NEAR.',
    'In April 2022 a whitehat known as pwning.eth found that the precompile believed any call carrying a value had really received that value. A DELEGATECALL inherits the value without sending anything. Aurora patched it and paid a $6M bounty. No funds were lost.',
    'Replay what an attacker could have done, compare the two call contexts in the inspector, then find the trust mistake.',
  ],
  facts: [
    { k: 'At risk', v: 'About 70k ETH plus other assets' },
    { k: 'Root cause', v: 'Inherited msg.value was trusted' },
    { k: 'Outcome', v: 'Responsible disclosure, $6M bounty' },
  ],
  watchFor: [
    'Compare the honest withdrawal with the exploit: where does ETH actually move?',
    'The exploit contract never sends ETH to the precompile.',
    'Watch the balance sheet: ETH debited versus nETH paid out.',
    'In the inspector, compare context.address in the two calls.',
  ],
  actors: [
    { id: 'user', label: 'Honest user', pos: [-7, -0.4, 2.4], kind: 'core', hue: 'gold' },
    { id: 'atk', label: 'Attacker', pos: [-7, 1.6, -2.4], kind: 'shard', hue: 'ember' },
    { id: 'ctr', label: 'Exploit contract', sub: 'uses DELEGATECALL', pos: [-3.4, 1.2, -1.2], kind: 'shard', hue: 'ember' },
    { id: 'pre', label: 'ExitToNear', sub: 'built-in precompile', pos: [0.6, 0, 0], kind: 'gate', hue: 'violet' },
    { id: 'eng', label: 'Aurora Engine', sub: 'turns logs into payouts', pos: [1.2, 2.8, -2.8], kind: 'core', hue: 'violet' },
    { id: 'near', label: 'NEAR bridge', sub: 'holds the real funds', pos: [7, 0, 0], kind: 'core', hue: 'mint' },
  ],
  steps: [
    {
      from: 'user', to: 'pre', kind: 'ok', title: 'Honest withdrawal', chip: 'sends 1 ETH',
      payload: 'CALL 0xf1, value=1',
      detail: 'A user withdraws by sending 1 ETH straight to the ExitToNear precompile. The ETH really moves, so their Aurora balance drops by 1.',
      after: { debited: 1 },
      tech: {
        call: 'user → ExitToNear.call{value: 1 ether}(abi.encode("alice.near"))',
        rows: [
          { k: 'opcode', v: 'CALL (0xf1)' },
          { k: 'context.address', v: 'EXIT_ADDRESS (the precompile itself)', tone: 'ok' },
          { k: 'apparent_value', v: '1 ETH' },
          { k: 'ETH transferred to precompile', v: '1 ETH', tone: 'ok' },
          { k: 'user balance', v: '−1 ETH', tone: 'ok' },
        ],
        checks: [{ label: 'call frame is a direct CALL to the precompile', pass: true }],
      },
    },
    {
      from: 'pre', to: 'eng', kind: 'ok', title: 'Exit log', chip: 'exit event',
      payload: 'ExitToNear(…, 1)',
      detail: 'The precompile writes an exit log with the amount. The engine turns logs from this address into NEAR payouts.',
      tech: {
        call: 'precompile returns Log::exit_to_near(sender, dest, amount)',
        rows: [
          { k: 'log.address', v: 'EXIT_ADDRESS' },
          { k: 'log.amount', v: '1 ETH', tone: 'ok' },
          { k: 'amount actually received', v: '1 ETH', tone: 'ok' },
        ],
      },
    },
    {
      from: 'eng', to: 'near', kind: 'ok', title: 'Payout', chip: 'release 1 nETH',
      payload: 'ft_transfer(1)',
      detail: 'NEAR pays out 1 nETH. One ETH debited, one nETH paid: the books balance.',
      after: { paid: 1 },
      badge: { actor: 'eng', text: 'payout = debit', tone: 'ok' },
      tech: {
        call: 'engine schedules NEAR promise: ft_transfer(receiver = alice.near, amount = 1)',
        rows: [
          { k: 'Aurora debited', v: '1 ETH', tone: 'ok' },
          { k: 'NEAR paid', v: '1 nETH', tone: 'ok' },
        ],
      },
    },
    {
      from: 'atk', to: 'ctr', kind: 'bad', title: 'The setup', chip: 'exploit(1 ETH)',
      payload: 'CALL 0xf1, value=1',
      detail: 'The attacker calls their own contract with 1 ETH attached. Nothing unusual has happened yet.',
      tech: {
        call: 'attacker → Exploit.exploit{value: 1 ether}()',
        rows: [
          { k: 'context.address', v: 'Exploit contract' },
          { k: 'apparent_value', v: '1 ETH  (sits inside the exploit contract)' },
          { k: 'note', v: 'An ordinary payable call. The trick comes next.' },
        ],
      },
    },
    {
      from: 'ctr', to: 'pre', kind: 'bad', title: 'DELEGATECALL', chip: 'delegatecall',
      payload: 'opcode 0xf4',
      blockable: true,
      blockedText: 'Rejected. The call context does not match the precompile’s own address, so it returns an error and nothing is scheduled.',
      detail: 'The contract uses DELEGATECALL instead of a normal call. The precompile runs in the contract’s context and inherits msg.value, but no ETH is transferred to it.',
      badge: { actor: 'pre', text: 'saw 1 ETH, got 0', tone: 'bad' },
      tech: {
        call: 'address(EXIT_ADDRESS).delegatecall(abi.encode("attacker.near"))',
        rows: [
          { k: 'opcode', v: 'DELEGATECALL (0xf4)', tone: 'bad' },
          { k: 'context.address', v: 'Exploit contract  (≠ EXIT_ADDRESS)', tone: 'bad' },
          { k: 'apparent_value', v: '1 ETH  (inherited from the parent frame)', tone: 'bad' },
          { k: 'ETH transferred to precompile', v: '0', tone: 'bad' },
        ],
        checks: [
          { label: 'context.address == EXIT_ADDRESS', pass: false, skipped: true },
          { label: 'precompile balance rose by apparent_value', pass: false, skipped: true },
        ],
      },
      techBlocked: {
        call: 'address(EXIT_ADDRESS).delegatecall(…)  // patched precompile',
        rows: [
          { k: 'context.address', v: 'Exploit contract', tone: 'bad' },
          { k: 'EXIT_ADDRESS', v: 'precompile’s own address' },
          { k: 'result', v: 'Err: invalid call context. No log is emitted.', tone: 'ok' },
        ],
        checks: [{ label: 'context.address == EXIT_ADDRESS', pass: false }],
      },
    },
    {
      from: 'pre', to: 'eng', kind: 'bad', title: 'A log for ETH that never moved', chip: 'exit event: 1',
      payload: 'ExitToNear(…, 1)',
      detail: 'The precompile trusts the inherited value and writes an exit log for 1 ETH, even though it received none.',
      tech: {
        call: 'precompile returns Log::exit_to_near(sender, dest, amount = apparent_value)',
        rows: [
          { k: 'log.address', v: 'EXIT_ADDRESS  (looks identical to an honest log)', tone: 'bad' },
          { k: 'log.amount', v: '1 ETH', tone: 'bad' },
          { k: 'amount actually received', v: '0', tone: 'bad' },
        ],
      },
    },
    {
      from: 'eng', to: 'near', kind: 'bad', title: 'Paid twice', chip: 'release 1 nETH', impact: true,
      payload: 'ft_transfer(1)',
      detail: 'The engine trusts any log from the precompile’s address and schedules a payout. NEAR pays 1 nETH while nothing was debited on Aurora.',
      after: { paid: 2 },
      badge: { actor: 'eng', text: 'paid a log it never verified', tone: 'bad' },
      tech: {
        call: 'engine schedules NEAR promise: ft_transfer(receiver = attacker.near, amount = 1)',
        rows: [
          { k: 'Aurora debited so far', v: '1 ETH (the honest withdrawal)' },
          { k: 'NEAR paid so far', v: '2 nETH', tone: 'bad' },
          { k: 'engine check', v: 'log.address == EXIT_ADDRESS, nothing more', tone: 'bad' },
        ],
        checks: [
          { label: 'log.address == EXIT_ADDRESS', pass: true },
          { label: 'debit on Aurora matches log.amount', pass: false, skipped: true },
        ],
      },
    },
    {
      from: 'near', to: 'atk', kind: 'bad', title: 'Repeat', chip: '1 nETH, bridge back',
      payload: 'bridge nETH → Aurora',
      detail: 'The attacker bridges the nETH back to Aurora, doubling their balance, and could repeat it. This one was reported by a whitehat instead.',
      tech: {
        rows: [
          { k: 'attacker position', v: '+1 ETH per loop, at roughly the cost of gas', tone: 'bad' },
          { k: 'ceiling', v: 'everything the NEAR side holds (~70k ETH plus other assets)', tone: 'bad' },
          { k: 'what happened instead', v: 'responsible disclosure and a $6M bounty', tone: 'ok' },
        ],
      },
    },
  ],
  meters: [
    { id: 'debited', label: 'ETH debited on Aurora', start: 0 },
    { id: 'paid', label: 'nETH paid out on NEAR', start: 0 },
  ],
  status: (m) =>
    m.paid - m.debited > 0.5
      ? { tone: 'bad', text: `Paid out ${Math.round(m.paid - m.debited)} nETH that was never debited` }
      : m.paid > 0
        ? { tone: 'ok', text: 'Payouts match debits' }
        : { tone: 'idle', text: 'Waiting for a withdrawal' },
  invariant: {
    name: 'Payout equals debit',
    expr: 'Σ nETH paid out on NEAR  ≤  Σ ETH debited on Aurora',
    note: 'Every payout the engine schedules must correspond to value that really left a user’s Aurora balance.',
    holds: (m) => m.paid <= m.debited + 0.5,
  },
  code: {
    title: 'exit_to_near precompile (simplified)',
    lines: [
      { n: 1, code: 'fn exit_to_near(ctx: &CallContext, input: &[u8]) -> Result<Log> {', note: 'This is just the function signature.' },
      { n: 2, code: '    // value attached to the current call frame', note: 'Comments do not run, so they cannot be the bug.' },
      { n: 3, code: '    let amount = ctx.apparent_value;' },
      { n: 4, code: '    let dest   = parse_destination(input)?;', note: 'Parsing the destination is fine.' },
      { n: 5, code: '    // describe the withdrawal for the engine', note: 'Comments do not run, so they cannot be the bug.' },
      { n: 6, code: '    Ok(Log::exit_to_near(ctx.sender, dest, amount))', note: 'Logging is fine. The amount it logs is the problem.' },
      { n: 7, code: '}', note: 'Nothing wrong here.' },
      { n: 8, code: '// engine: every log from EXIT_ADDRESS becomes a NEAR transfer of that amount' },
    ],
    vulnerable: [3, 8],
    hint: 'Which value does the precompile read, and what does DELEGATECALL do to msg.value?',
    explain:
      'apparent_value is the value of the call frame, and a DELEGATECALL inherits it without moving any ETH. The precompile trusted it, and the engine trusted any log from the precompile’s address, so a payout was scheduled for ETH that was never sent.',
  },
  bench: {
    title: 'Call-context bench',
    intro: 'Pick how the contract calls the precompile and whether the precompile checks its own context, then run a withdrawal of 1 ETH.',
    controls: [
      {
        id: 'mode', label: 'Opcode used by the caller', initial: 'delegatecall',
        options: [
          { v: 'call', label: 'CALL (0xf1)' },
          { v: 'delegatecall', label: 'DELEGATECALL (0xf4)' },
          { v: 'callcode', label: 'CALLCODE (0xf2)' },
        ],
      },
      {
        id: 'chk', label: 'Precompile checks context.address', initial: 'off',
        options: [{ v: 'off', label: 'No (original)' }, { v: 'on', label: 'Yes (patched)' }],
      },
    ],
    run: (v) => {
      const direct = v.mode === 'call';
      const checked = v.chk === 'on';
      const opName = v.mode === 'call' ? 'CALL' : v.mode === 'callcode' ? 'CALLCODE' : 'DELEGATECALL';
      const ctxRow = direct
        ? { k: 'context.address', v: 'EXIT_ADDRESS', tone: 'ok' as const }
        : { k: 'context.address', v: 'caller contract  (≠ EXIT_ADDRESS)', tone: 'bad' as const };
      if (!direct && checked) {
        return {
          rows: [
            { k: 'opcode', v: opName },
            ctxRow,
            { k: 'result', v: 'Err: invalid call context. No log.', tone: 'ok' },
          ],
          verdict: { tone: 'ok', text: 'Blocked. The precompile refuses to run inside another contract’s context.' },
        };
      }
      if (!direct) {
        return {
          rows: [
            { k: 'opcode', v: opName, tone: 'bad' },
            ctxRow,
            { k: 'apparent_value', v: '1 ETH  (inherited)', tone: 'bad' },
            { k: 'ETH received by precompile', v: '0', tone: 'bad' },
            { k: 'log emitted', v: 'ExitToNear(…, 1 ETH)', tone: 'bad' },
          ],
          verdict: { tone: 'bad', text: 'A payout is scheduled for ETH that never moved. Free nETH.' },
        };
      }
      return {
        rows: [
          { k: 'opcode', v: 'CALL', tone: 'ok' },
          ctxRow,
          { k: 'ETH received by precompile', v: '1 ETH', tone: 'ok' },
          { k: 'log emitted', v: 'ExitToNear(…, 1 ETH)', tone: 'ok' },
        ],
        verdict: { tone: 'ok', text: 'Honest withdrawal. The log is backed by a real transfer.' },
      };
    },
  },
  fixes: [
    {
      id: 'cap', correct: false, title: 'Cap withdrawals per transaction',
      body: 'Limit how much one transaction can withdraw.',
      why: 'The attacker can simply loop, and honest users get blocked. The trust mistake is still there.',
    },
    {
      id: 'eoa', correct: false, title: 'Only let externally owned accounts call it',
      body: 'Block contracts from using the precompile.',
      why: 'ERC-20 wrappers legitimately call this precompile, so normal withdrawals would break while the underlying bug stays.',
    },
    {
      id: 'ctx', correct: true, title: 'Reject calls that are not a direct call to the precompile',
      body: 'Return an error unless the call context’s address matches the precompile’s own address, which rules out DELEGATECALL-style entry.',
      why: 'This matches the shape of the real fix: the precompile now refuses to run inside someone else’s context.',
    },
  ],
  deepDive: [
    {
      title: 'Three ways to call a contract',
      body: 'CALL runs the callee’s code in the callee’s own context and really transfers value. DELEGATECALL runs the callee’s code in the caller’s context and keeps msg.sender and msg.value from the parent frame. CALLCODE is the older variant that runs in the caller’s context but sets its own value. A built-in contract has to be safe against all three, not only the one it was designed for.',
      code: 'CALL         ctx.address = callee   value moves  caller → callee\nDELEGATECALL ctx.address = caller   value inherited, nothing moves\nCALLCODE     ctx.address = caller   value set by caller, nothing reaches callee',
    },
    {
      title: 'Why the log looked legitimate',
      body: 'The engine could only see logs. A log from EXIT_ADDRESS with an amount is exactly what an honest call produces, so the forged one was indistinguishable at that layer. The only place the difference existed was the precompile’s own call context, which is why the fix lives there.',
    },
    {
      title: 'What the fix asserts',
      body: 'Before doing anything, the precompile compares the call context’s address with its own. A DELEGATECALL or CALLCODE entry has a different context address, so it returns an error and emits no log.',
      code: 'if ctx.address != EXIT_ADDRESS {\n    return Err(ExitError::Other("ERR_INVALID_CONTEXT"));  // illustrative message\n}',
    },
    {
      title: 'Defence in depth',
      body: 'A second control that the engine matches each exit log against a real balance change on Aurora would have caught the mismatch even with the precompile bug present. Two independent checks mean one bug is not a loss of funds.',
    },
  ],
  detect: [
    'Payouts on NEAR whose matching ETH debit on Aurora is missing in the same transaction.',
    'Exit logs from a transaction where the precompile’s balance did not change.',
    'Any use of the precompile through a DELEGATECALL or CALLCODE trace.',
  ],
  lessons: [
    'Never treat a context value like msg.value as proof that value moved. Check the real balance change.',
    'Built-in contracts must defend against every calling mode: CALL, DELEGATECALL and CALLCODE.',
    'Bug bounties work. A $6M payout was far cheaper than an incident of this size.',
    'Add a regression test for every fixed bug so it cannot quietly return.',
  ],
  sources: 'Based on Aurora’s disclosure and Immunefi’s bugfix review.',
};
