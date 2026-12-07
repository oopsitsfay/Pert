// The user: mint demo dUSDT, save rules (setGuard) and deposit.
'use strict';
const { d, VAULT, ERC20, T, pub, wallet, send, parseUnits, maxUint256 } = require('./common');

(async () => {
  const user = wallet('USER_KEY');
  const agent = wallet('AGENT_KEY', 'USER_KEY');
  const me = user.account.address;
  const capUnits = Number(process.env.CAP_UNITS || 50);           // 50 units...
  const spendUnit = parseUnits(process.env.SPEND_UNIT || '10', 6); // ...of 10 dUSDT = 500 dUSDT/day
  const allowMask = 1 << T.dOKB.id;                                // only dOKB may be bought

  await send(user, { address: T.dUSDT.address, abi: ERC20, functionName: 'mint', args: [me, parseUnits('1000', 6)] });
  const g = await pub.readContract({ address: d.vault, abi: VAULT, functionName: 'guards', args: [me] });
  const active = g[4];
  await send(user, { address: d.vault, abi: VAULT, functionName: 'setGuard', args: [T.dUSDT.address, allowMask, capUnits, spendUnit, agent.account.address], value: active ? 0n : BigInt(d.setupFee) });
  await send(user, { address: T.dUSDT.address, abi: ERC20, functionName: 'approve', args: [d.vault, maxUint256] });
  await send(user, { address: d.vault, abi: VAULT, functionName: 'deposit', args: [T.dUSDT.address, parseUnits('1000', 6)] });
  console.log(`user ${me}: rules saved (allow dOKB only, cap ${capUnits} x ${process.env.SPEND_UNIT || 10} dUSDT/day, agent ${agent.account.address}); deposited 1000 dUSDT`);
})().catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
