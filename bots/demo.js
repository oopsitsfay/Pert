// Runs every demo scenario end to end against the deployed vault and the real circuit.
//   1 honest fill            -> APPROVED
//   2 shady solver (-2%)     -> BLOCKED (output)
//   3 rogue agent: scam token-> BLOCKED (token)
//   4 rogue agent: over cap  -> BLOCKED (cap)
//   5 expired intent         -> BLOCKED (expired)   (waits ~65s unless FAST_EXPIRY=1 on a local fork)
'use strict';
const { wallet, pub, fairOut, fillIntent, d } = require('./common');
const { post } = require('./agent');
const { honestFill } = require('./honest-solver');
const { shadyFill } = require('./shady-solver');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const agent = wallet('AGENT_KEY', 'USER_KEY');
  const solver = wallet('SOLVER_KEY', 'USER_KEY');
  const user = wallet('USER_KEY').account.address;
  console.log(`Pert demo: vault ${d.vault}, circuit #${d.circuitId} on processor ${d.processor}\n`);
  const results = [];
  const expect = (name, ev, want) => results.push({ name, got: ev.eventName === 'Approved' ? 'APPROVED' : `BLOCKED:${ev.args.reasons}`, want });

  console.log('1. Honest trade');
  let it = await post(agent, user, 'normal');
  expect('honest', (await honestFill(solver, it.id)).event, 'APPROVED');

  console.log('2. Shady solver underpays');
  it = await post(agent, user, 'normal');
  expect('shady', (await shadyFill(solver, it.id)).event, 'BLOCKED:1');
  console.log('   ...then an honest solver fills the same intent');
  expect('honest-after-shady', (await honestFill(solver, it.id)).event, 'APPROVED');

  console.log('3. Rogue agent buys a scam token');
  it = await post(agent, user, 'scam');
  expect('scam', (await fillIntent(solver, it.id, fairOut(it.amountIn), 'any solver')).event, 'BLOCKED:4');

  console.log('4. Rogue agent overspends');
  it = await post(agent, user, 'overcap');
  expect('overcap', (await fillIntent(solver, it.id, fairOut(it.amountIn), 'any solver')).event, 'BLOCKED:2');

  console.log('5. Stale intent filled after its deadline');
  it = await post(agent, user, 'expiring');
  if (process.env.FAST_EXPIRY === '1') {
    await pub.request({ method: 'evm_increaseTime', params: [120] });
    await pub.request({ method: 'evm_mine', params: [] });
  } else {
    console.log('   waiting 65s for the deadline to pass...');
    await sleep(65_000);
  }
  expect('expired', (await honestFill(solver, it.id)).event, 'BLOCKED:8');

  console.log('\nSummary');
  let bad = 0;
  for (const r of results) {
    const ok = r.got === r.want;
    if (!ok) bad++;
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(20)} ${r.got}${ok ? '' : ` (expected ${r.want})`}`);
  }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
