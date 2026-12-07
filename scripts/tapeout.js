// Mints the NAND transistors the guard circuit needs and tapes it out on the processor.
// PERMANENT: run `npm run circuit:test` first. Use --dry to only print the plan.
'use strict';
const fs = require('fs');
const path = require('path');
const { parseAbi, formatEther, parseEventLogs } = require('viem');
const { pub, wallet, saveDeployment } = require('./lib');

const PROC_ABI = parseAbi([
  'function tapeout(bytes netlist, uint32 nIn, uint32 nOut) payable',
  'function TAPEOUT_FEE() view returns (uint256)',
  'function transistorsContract() view returns (address)',
  'function circuitInfo(uint256) view returns (uint256,uint256,uint256,uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
]);
const NAND_ABI = parseAbi([
  'function mint(uint256 id, uint256 amount) payable',
  'function mintPrice() view returns (uint256)',
  'function protocolFee() view returns (uint256)',
  'function balanceOf(address, uint256) view returns (uint256)',
  'function supplyCap() view returns (uint256)',
  'function minted() view returns (uint256)',
]);

(async () => {
  const dry = process.argv.includes('--dry');
  const processor = process.env.PROCESSOR;
  if (!processor) throw new Error('set PROCESSOR');
  const c = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'circuit', 'out', 'guard.json'), 'utf8'));
  const w = wallet('DEPLOYER_KEY');
  const me = w.account.address;

  const nand = await pub.readContract({ address: processor, abi: PROC_ABI, functionName: 'transistorsContract' });
  const [fee, price, pfee, have, cap, minted, bal] = await Promise.all([
    pub.readContract({ address: processor, abi: PROC_ABI, functionName: 'TAPEOUT_FEE' }),
    pub.readContract({ address: nand, abi: NAND_ABI, functionName: 'mintPrice' }),
    pub.readContract({ address: nand, abi: NAND_ABI, functionName: 'protocolFee' }),
    pub.readContract({ address: nand, abi: NAND_ABI, functionName: 'balanceOf', args: [me, 0n] }),
    pub.readContract({ address: nand, abi: NAND_ABI, functionName: 'supplyCap' }),
    pub.readContract({ address: nand, abi: NAND_ABI, functionName: 'minted' }),
    pub.getBalance({ address: me }),
  ]);
  const need = BigInt(c.gates) > have ? BigInt(c.gates) - have : 0n;
  const mintCost = need > 0n ? need * price + pfee : 0n;
  console.log(`circuit: ${c.nIn} in, ${c.nOut} out, ${c.gates} NAND gates`);
  console.log(`processor ${processor}, NAND token ${nand} (${minted}/${cap} minted)`);
  console.log(`NANDs held ${have}, to mint ${need}: ${formatEther(mintCost)} OKB; tape-out fee ${formatEther(fee)} OKB`);
  console.log(`wallet ${me} balance ${formatEther(bal)} OKB`);
  if (dry) return;

  if (need > 0n) {
    const h = await w.writeContract({ address: nand, abi: NAND_ABI, functionName: 'mint', args: [0n, need], value: mintCost });
    const rc = await pub.waitForTransactionReceipt({ hash: h });
    if (rc.status !== 'success') throw new Error('NAND mint failed ' + h);
    console.log('minted NANDs:', h);
  }
  const h = await w.writeContract({ address: processor, abi: PROC_ABI, functionName: 'tapeout', args: [c.netlist, c.nIn, c.nOut], value: fee });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  if (rc.status !== 'success') throw new Error('tapeout failed ' + h);
  const logs = parseEventLogs({ abi: PROC_ABI, logs: rc.logs, eventName: 'Transfer' })
    .filter((l) => l.address.toLowerCase() === processor.toLowerCase() && l.args.to.toLowerCase() === me.toLowerCase());
  if (!logs.length) throw new Error('no circuit NFT minted? tx ' + h);
  const id = logs[0].args.tokenId;
  const info = await pub.readContract({ address: processor, abi: PROC_ABI, functionName: 'circuitInfo', args: [id] });
  console.log(`TAPED OUT: circuit ID ${id} (info: ${info.join(', ')}) tx ${h}`);
  saveDeployment({ chainId: 196, processor, circuitId: id.toString(), tapeoutTx: h, gates: c.gates });
  console.log('Next: CIRCUIT_ID=' + id + ' npm run circuit:verify, then npm run deploy');
})().catch((e) => { console.error(e.shortMessage || e.message); process.exit(1); });
