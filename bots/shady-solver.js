// Shady solver: tries to skim by paying 2% less than the user's minimum.
// Usage: node bots/shady-solver.js <intentId>
'use strict';
const { d, VAULT, pub, wallet, fillIntent } = require('./common');

async function shadyFill(solver, id) {
  const it = await pub.readContract({ address: d.vault, abi: VAULT, functionName: 'intents', args: [id] });
  return fillIntent(solver, id, (it[4] * 98n) / 100n, 'shady solver (2% under min)');
}
module.exports = { shadyFill };

if (require.main === module) {
  shadyFill(wallet('SOLVER_KEY', 'USER_KEY'), BigInt(process.argv[2])).catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
}
