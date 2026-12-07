// The AI agent: posts intents for the user. It holds a key, but only the vault's rules decide what settles.
// Usage: node bots/agent.js [normal|scam|overcap|expiring]   (default: all four)
'use strict';
const { d, VAULT, T, pub, wallet, send, parseUnits, parseEventLogs, fairOut } = require('./common');

async function post(agent, user, kind) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const block = await pub.getBlock();
  const t = block.timestamp > now ? block.timestamp : now;
  const spec = {
    normal:   { amountIn: parseUnits('100', 6), tokenOut: T.dOKB.address,  deadline: t + 3600n },
    scam:     { amountIn: parseUnits('100', 6), tokenOut: T.dSCAM.address, deadline: t + 3600n },
    overcap:  { amountIn: parseUnits('600', 6), tokenOut: T.dOKB.address,  deadline: t + 3600n },
    expiring: { amountIn: parseUnits('100', 6), tokenOut: T.dOKB.address,  deadline: t + 60n },
  }[kind];
  if (!spec) throw new Error('unknown intent kind ' + kind);
  const minOut = (fairOut(spec.amountIn) * 99n) / 100n; // accept up to 1% slippage
  const rc = await send(agent, { address: d.vault, abi: VAULT, functionName: 'postIntent', args: [user, spec.amountIn, spec.tokenOut, minOut, spec.deadline] });
  const ev = parseEventLogs({ abi: VAULT, logs: rc.logs, eventName: 'IntentPosted' })[0];
  console.log(`  agent posted ${kind.padEnd(9)} intent #${ev.args.id}  (sell ${spec.amountIn / 10n ** 6n} dUSDT, minOut ${minOut})`);
  return { id: ev.args.id, minOut, ...spec };
}

module.exports = { post };

if (require.main === module) {
  (async () => {
    const agent = wallet('AGENT_KEY', 'USER_KEY');
    const user = wallet('USER_KEY').account.address;
    const kinds = process.argv[2] ? [process.argv[2]] : ['normal', 'scam', 'overcap', 'expiring'];
    for (const k of kinds) await post(agent, user, k);
  })().catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
}
