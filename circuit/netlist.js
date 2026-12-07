// NAND netlist builder + simulator in the TapeOut processor format.
//
// Format (reverse-engineered from circuit #10 on processor 0x7315...8F22 and
// verified against live eval() results):
//   wire 0 = constant 0, wire 1 = constant 1
//   wires 2 .. 2+nIn-1 = input bits
//   each gate is 7 bytes: [0x00 flag][3-byte wire a][3-byte wire b], big-endian,
//   and its output becomes the next wire number
//   outputs = the last nOut wires, output bit 0 first
'use strict';

class Netlist {
  constructor(nIn) {
    this.nIn = nIn;
    this.gates = [];
  }
  input(i) { return 2 + i; }
  nand(a, b) {
    const w = 2 + this.nIn + this.gates.length;
    if (a >= w || b >= w) throw new Error('gate references a later wire');
    this.gates.push([a, b]);
    return w;
  }
  not(a) { return this.nand(a, a); }
  and(a, b) { return this.not(this.nand(a, b)); }

  toBytes() {
    const out = new Uint8Array(this.gates.length * 7);
    this.gates.forEach(([a, b], k) => {
      const o = k * 7;
      out[o] = 0;
      out[o + 1] = (a >> 16) & 0xff; out[o + 2] = (a >> 8) & 0xff; out[o + 3] = a & 0xff;
      out[o + 4] = (b >> 16) & 0xff; out[o + 5] = (b >> 8) & 0xff; out[o + 6] = b & 0xff;
    });
    return out;
  }
}

// Parse processor-format bytes back into gates.
function parse(bytes) {
  if (bytes.length % 7 !== 0) throw new Error('netlist length not a multiple of 7');
  const gates = [];
  for (let i = 0; i < bytes.length; i += 7) {
    if (bytes[i] !== 0) throw new Error(`unknown gate flag ${bytes[i]} at gate ${i / 7}`);
    gates.push([
      (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3],
      (bytes[i + 4] << 16) | (bytes[i + 5] << 8) | bytes[i + 6],
    ]);
  }
  return gates;
}

// Simulate gates on an array of input bits; returns the output byte(s) as a number.
function simulate(gates, nOut, bits) {
  const w = [0, 1, ...bits];
  for (const [a, b] of gates) w.push(1 - (w[a] & w[b]));
  let v = 0;
  for (let i = 0; i < nOut; i++) v |= w[w.length - nOut + i] << i;
  return v;
}

module.exports = { Netlist, parse, simulate };
