// Compares the processor's eval() for a taped-out circuit against the reference model.
// Usage: RPC_URL=https://rpc.xlayer.tech PROCESSOR=0x... CIRCUIT_ID=nn node circuit/verify-onchain.js [count]
'use strict';
const { modelByte, encodeInput } = require('./model');

const RPC = process.env.RPC_URL || 'https://rpc.xlayer.tech';
const PROCESSOR = process.env.PROCESSOR;
const ID = BigInt(process.env.CIRCUIT_ID || '0');
const COUNT = Number(process.argv[2] || 60);
if (!PROCESSOR || !ID) { console.error('set PROCESSOR and CIRCUIT_ID'); process.exit(2); }

const hex = (n, bytes) => n.toString(16).padStart(bytes * 2, '0');
async function evalOnChain(inputBytes) {
  // eval(uint256,bytes) selector 0x934d06ea
  const data = '0x934d06ea' + hex(ID, 32) + hex(64n, 32) + hex(BigInt(inputBytes.length), 32)
    + Buffer.from(inputBytes).toString('hex').padEnd(64, '0');
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: PROCESSOR, data }, 'latest'] }) });
  const j = await res.json();
  if (j.error) throw new Error(JSON.stringify(j.error));
  const r = j.result.slice(2);
  const len = parseInt(r.slice(64, 128), 16);
  return parseInt(r.slice(128, 128 + len * 2).slice(0, 2), 16);
}

(async () => {
  const rnd = (k) => (Math.random() * k) | 0;
  const cases = [
    { outU: 200, minU: 200, spentU: 10, capU: 10, tokenId: 1, allowMask: 0b10 },   // exact pass
    { outU: 199, minU: 200, spentU: 10, capU: 10, tokenId: 1, allowMask: 0b10 },   // output fail
    { outU: 200, minU: 200, spentU: 11, capU: 10, tokenId: 1, allowMask: 0b10 },   // cap fail
    { outU: 200, minU: 200, spentU: 10, capU: 10, tokenId: 2, allowMask: 0b10 },   // token fail
    { outU: 255, minU: 200, spentU: 255, capU: 254, tokenId: 15, allowMask: 0x8000 },
    { outU: 0, minU: 200, spentU: 255, capU: 1, tokenId: 0, allowMask: 0 },        // everything fails
  ];
  while (cases.length < COUNT) cases.push({ outU: rnd(256), minU: rnd(256), spentU: rnd(256), capU: rnd(256), tokenId: rnd(16), allowMask: rnd(65536) });
  let fails = 0;
  for (const c of cases) {
    const got = await evalOnChain(encodeInput(c));
    const want = modelByte(c);
    if (got !== want) { fails++; console.error('MISMATCH', JSON.stringify(c), 'chain', got, 'model', want); }
  }
  console.log(`${cases.length} on-chain evals, ${fails} mismatches`);
  process.exit(fails ? 1 : 0);
})();
