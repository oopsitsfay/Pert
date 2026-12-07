// Reference model of the Pert guard circuit. This is the source of truth:
// the NAND netlist is tested against it before tape-out.
'use strict';

// Inputs (52 bits):  0-7 out_units | 8-15 min_units | 16-23 spent_after
//                    24-31 cap_units | 32-35 token_id | 36-51 allow_mask
// Outputs (4 bits):  0 ALLOW | 1 FAIL_OUTPUT | 2 FAIL_CAP | 3 FAIL_TOKEN
const N_IN = 52;
const N_OUT = 4;

function guard({ outU, minU, spentU, capU, tokenId, allowMask }) {
  const A = outU >= minU;                         // minimum output
  const B = spentU <= capU;                       // daily cap
  const C = ((allowMask >> tokenId) & 1) === 1;   // token allowlist
  return { allow: A && B && C, failOutput: !A, failCap: !B, failToken: !C };
}

// Pack the fields into the 52 input bits (bit i = input wire i).
function toBits({ outU, minU, spentU, capU, tokenId, allowMask }) {
  const bits = [];
  const push = (v, n) => { for (let i = 0; i < n; i++) bits.push((v >> i) & 1); };
  push(outU, 8); push(minU, 8); push(spentU, 8); push(capU, 8);
  push(tokenId, 4); push(allowMask, 16);
  return bits;
}

// Processor input encoding (verified on X Layer mainnet):
// input bit i lives in byte i>>3, bit (i & 7), least significant first.
function encodeInput(fields) {
  const bits = toBits(fields);
  const out = new Uint8Array(Math.ceil(N_IN / 8));
  bits.forEach((b, i) => { if (b) out[i >> 3] |= 1 << (i & 7); });
  return out;
}

// Output byte -> flags (output bit i = bit i of byte 0).
function decodeOutput(byte) {
  return {
    allow: (byte & 1) === 1,
    failOutput: (byte & 2) !== 0,
    failCap: (byte & 4) !== 0,
    failToken: (byte & 8) !== 0,
  };
}

function modelByte(fields) {
  const r = guard(fields);
  return (r.allow ? 1 : 0) | (r.failOutput ? 2 : 0) | (r.failCap ? 4 : 0) | (r.failToken ? 8 : 0);
}

module.exports = { N_IN, N_OUT, guard, toBits, encodeInput, decodeOutput, modelByte };
