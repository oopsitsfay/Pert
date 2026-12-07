'use strict';
const { parseUnits, formatUnits, maxUint256 } = require('viem');
const { pub, wallet, artifact, loadDeployment, send, parseEventLogs, reasonText } = require('../scripts/lib');

const d = loadDeployment();
if (!d.vault) throw new Error('no deployment found: run npm run deploy');
const VAULT = artifact('GuardVault').abi;
const ERC20 = artifact('DemoToken').abi;
const T = d.tokens;

// Demo market: 1 dOKB = 50 dUSDT. A fair quote for amountIn dUSDT.
const PRICE_USDT_PER_OKB = 50n;
const fairOut = (amountInUsdt) => (amountInUsdt * 10n ** 18n) / (PRICE_USDT_PER_OKB * 10n ** 6n);

async function fillIntent(solverWallet, id, amountOut, label) {
  const tokenOut = (await pub.readContract({ address: d.vault, abi: VAULT, functionName: 'intents', args: [id] }))[3];
  const allowance = await pub.readContract({ address: tokenOut, abi: ERC20, functionName: 'allowance', args: [solverWallet.account.address, d.vault] });
  if (allowance < amountOut * 2n) await send(solverWallet, { address: tokenOut, abi: ERC20, functionName: 'approve', args: [d.vault, maxUint256] });
  const bal = await pub.readContract({ address: tokenOut, abi: ERC20, functionName: 'balanceOf', args: [solverWallet.account.address] });
  if (bal < amountOut * 2n) await send(solverWallet, { address: tokenOut, abi: ERC20, functionName: 'mint', args: [solverWallet.account.address, parseUnits('1000', 18)] });

  const rc = await send(solverWallet, { address: d.vault, abi: VAULT, functionName: 'fill', args: [id, amountOut], gas: 1_500_000n });
  const ev = parseEventLogs({ abi: VAULT, logs: rc.logs }).find((l) => l.eventName === 'Approved' || l.eventName === 'Blocked');
  const out = ev.eventName === 'Approved'
    ? `APPROVED  circuit out=0b${ev.args.circuitOut.toString(2).padStart(4, '0')}  fee ${formatUnits(ev.args.fee, 18)}`
    : `BLOCKED   reasons: ${reasonText(ev.args.reasons)}  circuit out=0b${ev.args.circuitOut.toString(2).padStart(4, '0')}`;
  console.log(`  ${label.padEnd(28)} intent #${id}: ${out}  gas ${rc.gasUsed}  tx ${rc.transactionHash}`);
  return { event: ev, receipt: rc };
}

module.exports = { d, VAULT, ERC20, T, pub, wallet, send, parseUnits, formatUnits, maxUint256, fairOut, fillIntent, parseEventLogs };
