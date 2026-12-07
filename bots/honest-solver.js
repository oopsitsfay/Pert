// Honest solver: fills at the fair demo price (1 dOKB = 50 dUSDT), above the user's minimum.
// Usage: node bots/honest-solver.js <intentId>
'use strict';
const { d, VAULT, pub, wallet, fairOut, fillIntent } = require('./common');

async function honestFill(solver, id) {
  const it = await pub.readContract({ address: d.vault, abi: VAULT, functionName: 'intents', args: [id] });
  return fillIntent(solver, id, fairOut(it[2]), 'honest solver (fair price)');
}
module.exports = { honestFill };

if (require.main === module) {
  honestFill(wallet('SOLVER_KEY', 'USER_KEY'), BigInt(process.argv[2])).catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
}
