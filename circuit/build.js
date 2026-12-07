// Builds the Pert guard circuit as a NAND netlist.
// Run: node circuit/build.js   -> writes circuit/out/guard.netlist.hex + guard.json
'use strict';
const fs = require('fs');
const path = require('path');
const { Netlist } = require('./netlist');
const { N_IN, N_OUT } = require('./model');

function buildGuard() {
  const n = new Netlist(N_IN);
  const field = (start, len) => Array.from({ length: len }, (_, i) => n.input(start + i));
  const out = field(0, 8), min = field(8, 8), spent = field(16, 8), cap = field(24, 8);
  const tok = field(32, 4), mask = field(36, 16);

  // x >= y as the carry-out of x + ~y + 1. Per bit, with a = x_i and b = ~y_i:
  //   carry' = NAND( NAND(a, b), NAND(OR(a, b), carry) ),  OR(a, b) = NAND(~a, y_i)
  // Bit 0 has carry-in 1, so carry1 = OR(a, b).
  function gte(x, y) {
    let carry = null;
    for (let i = 0; i < x.length; i++) {
      const notX = n.not(x[i]);
      const notY = n.not(y[i]);
      const orAB = n.nand(notX, y[i]);          // x_i OR ~y_i
      if (carry === null) { carry = orAB; continue; }
      const t1 = n.nand(x[i], notY);            // NAND(x_i, ~y_i)
      const t2 = n.nand(orAB, carry);
      carry = n.nand(t1, t2);
    }
    return carry;
  }

  const A = gte(out, min);    // out_units >= min_units
  const B = gte(cap, spent);  // spent_after <= cap_units

  // 16:1 mux: C = mask[token_id]. mux(s, lo, hi) = NAND(NAND(lo, ~s), NAND(hi, s)).
  let level = mask;
  for (let s = 0; s < 4; s++) {
    const sel = tok[s];
    const nsel = n.not(sel);
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(n.nand(n.nand(level[i], nsel), n.nand(level[i + 1], sel)));
    }
    level = next;
  }
  const C = level[0];

  // Outputs must be the last 4 wires, in order: ALLOW, ~A, ~B, ~C.
  const ab = n.and(A, B);
  n.and(ab, C);   // ALLOW
  n.not(A);       // FAIL_OUTPUT
  n.not(B);       // FAIL_CAP
  n.not(C);       // FAIL_TOKEN
  return n;
}

if (require.main === module) {
  const n = buildGuard();
  const bytes = n.toBytes();
  const dir = path.join(__dirname, 'out');
  fs.mkdirSync(dir, { recursive: true });
  const hex = '0x' + Buffer.from(bytes).toString('hex');
  fs.writeFileSync(path.join(dir, 'guard.netlist.hex'), hex + '\n');
  fs.writeFileSync(path.join(dir, 'guard.json'), JSON.stringify({
    nIn: N_IN, nOut: N_OUT, gates: n.gates.length, bytes: bytes.length, netlist: hex,
  }, null, 2) + '\n');
  console.log(`guard circuit: ${N_IN} inputs, ${N_OUT} outputs, ${n.gates.length} NAND gates, ${bytes.length} bytes`);
}

module.exports = { buildGuard };
