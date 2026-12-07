// Checks the NAND netlist against the reference model.
// Run: node circuit/test.js   (exits non-zero on any mismatch)
'use strict';
const { buildGuard } = require('./build');
const { parse, simulate } = require('./netlist');
const { N_OUT, toBits, modelByte, encodeInput } = require('./model');

const n = buildGuard();
const gates = parse(n.toBytes()); // test the serialised bytes, not the in-memory gates
let checks = 0, fails = 0;

function check(f) {
  checks++;
  const got = simulate(gates, N_OUT, toBits(f));
  const want = modelByte(f);
  if (got !== want) {
    fails++;
    if (fails <= 10) console.error('MISMATCH', JSON.stringify(f), 'got', got, 'want', want);
  }
}

const edges = [0, 1, 2, 127, 128, 198, 199, 200, 201, 202, 253, 254, 255];
// 1. Both comparators, exhaustively over all 256 x 256 pairs.
for (let a = 0; a < 256; a++) for (let b = 0; b < 256; b++) {
  check({ outU: a, minU: b, spentU: 0, capU: 100, tokenId: 1, allowMask: 2 });
  check({ outU: 200, minU: 200, spentU: a, capU: b, tokenId: 1, allowMask: 2 });
}
// 2. Allowlist: every token id against every single-bit mask, plus random masks.
for (let t = 0; t < 16; t++) {
  for (let m = 0; m < 16; m++) check({ outU: 200, minU: 200, spentU: 1, capU: 1, tokenId: t, allowMask: 1 << m });
  for (let r = 0; r < 200; r++) check({ outU: 200, minU: 200, spentU: 1, capU: 1, tokenId: t, allowMask: (Math.random() * 65536) | 0 });
  check({ outU: 200, minU: 200, spentU: 1, capU: 1, tokenId: t, allowMask: 0xffff });
  check({ outU: 200, minU: 200, spentU: 1, capU: 1, tokenId: t, allowMask: 0 });
}
// 3. Edge-value cross product.
for (const o of edges) for (const s of edges) for (const c of edges) for (const t of [0, 1, 5, 15]) {
  check({ outU: o, minU: 200, spentU: s, capU: c, tokenId: t, allowMask: 0b1000000000100010 });
}
// 4. Fully random inputs.
for (let r = 0; r < 200000; r++) {
  const rnd = (k) => (Math.random() * k) | 0;
  check({ outU: rnd(256), minU: rnd(256), spentU: rnd(256), capU: rnd(256), tokenId: rnd(16), allowMask: rnd(65536) });
}
// 5. Encoding sanity: byte layout used by GuardVault._encode.
const enc = encodeInput({ outU: 0xab, minU: 0xc8, spentU: 0x12, capU: 0x34, tokenId: 0x5, allowMask: 0xbeef });
const expect = 'abc81234f5ee0b'; // byte4 = token | mask[0..3]<<4, byte5 = mask[4..11], byte6 = mask[12..15]
if (Buffer.from(enc).toString('hex') !== expect) { fails++; console.error('encodeInput layout wrong', Buffer.from(enc).toString('hex')); }

console.log(`${checks} checks, ${fails} failures, ${n.gates.length} gates`);
process.exit(fails ? 1 : 0);
