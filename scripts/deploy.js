// Deploys demo tokens + GuardVault and registers the tokens.
'use strict';
const { parseEther } = require('viem');
const { pub, wallet, artifact, loadDeployment, saveDeployment, send } = require('./lib');

async function deploy(w, name, args) {
  const { abi, bytecode } = artifact(name);
  const hash = await w.deployContract({ abi, bytecode, args, account: w.account });
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success' || !rc.contractAddress) throw new Error(`deploy ${name} failed ${hash}`);
  console.log(`${name}${args.length ? ' ' + args.filter((a) => typeof a === 'string' && !a.startsWith('0x')).join(' ') : ''}: ${rc.contractAddress}`);
  return rc.contractAddress;
}

(async () => {
  const d = loadDeployment();
  const processor = process.env.PROCESSOR || d.processor;
  const circuitId = BigInt(process.env.CIRCUIT_ID || d.circuitId || 0);
  if (!processor || !circuitId) throw new Error('need PROCESSOR and CIRCUIT_ID (run tapeout first)');
  const w = wallet('DEPLOYER_KEY');
  const treasury = process.env.TREASURY || w.account.address;
  const setupFee = parseEther(process.env.SETUP_FEE || '0.0001');

  const usdt = await deploy(w, 'DemoToken', ['Demo USDT (Pert demo, no value)', 'dUSDT', 6]);
  const okb = await deploy(w, 'DemoToken', ['Demo OKB (Pert demo, no value)', 'dOKB', 18]);
  const scam = await deploy(w, 'DemoToken', ['Demo SCAM (Pert demo, no value)', 'dSCAM', 18]);
  const vault = await deploy(w, 'GuardVault', [processor, circuitId, treasury, setupFee]);

  const { abi } = artifact('GuardVault');
  await send(w, { address: vault, abi, functionName: 'registerToken', args: [usdt, 1] });
  await send(w, { address: vault, abi, functionName: 'registerToken', args: [okb, 2] });
  await send(w, { address: vault, abi, functionName: 'registerToken', args: [scam, 3] });
  console.log('registered tokens: dUSDT=1 dOKB=2 dSCAM=3');

  const block = await pub.getBlockNumber();
  saveDeployment({
    chainId: 196, processor, circuitId: circuitId.toString(), vault, treasury, setupFee: setupFee.toString(),
    tokens: { dUSDT: { address: usdt, id: 1, decimals: 6 }, dOKB: { address: okb, id: 2, decimals: 18 }, dSCAM: { address: scam, id: 3, decimals: 18 } },
    deployBlock: block.toString(),
  });
  console.log('saved deployment. Next: npm run setup-user && npm run demo');
})().catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
