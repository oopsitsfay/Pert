// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Test double for the TapeOut processor: evaluates a netlist in the same
///         byte format (7 bytes per NAND gate; wire 0 = 0, wire 1 = 1, inputs from
///         wire 2, outputs = last nOut wires). Lets unit tests run the real netlist.
contract NetlistProcessor {
    struct Circuit { bytes netlist; uint32 nIn; uint32 nOut; }
    mapping(uint256 => Circuit) public circuits;

    function set(uint256 id, bytes calldata netlist, uint32 nIn, uint32 nOut) external {
        circuits[id] = Circuit(netlist, nIn, nOut);
    }

    function eval(uint256 id, bytes calldata input) external view returns (bytes memory out) {
        Circuit storage c = circuits[id];
        bytes memory nl = c.netlist;
        uint256 nGates = nl.length / 7;
        uint256 nIn = c.nIn;
        uint256 nOut = c.nOut;
        require(nGates > 0, "no circuit");
        bool[] memory w = new bool[](2 + nIn + nGates);
        w[1] = true;
        for (uint256 i = 0; i < nIn; i++) {
            uint256 byteIdx = i >> 3;
            if (byteIdx < input.length) w[2 + i] = (uint8(input[byteIdx]) >> (i & 7)) & 1 == 1;
        }
        for (uint256 k = 0; k < nGates; k++) {
            uint256 o = k * 7;
            uint256 a = (uint256(uint8(nl[o + 1])) << 16) | (uint256(uint8(nl[o + 2])) << 8) | uint256(uint8(nl[o + 3]));
            uint256 b = (uint256(uint8(nl[o + 4])) << 16) | (uint256(uint8(nl[o + 5])) << 8) | uint256(uint8(nl[o + 6]));
            w[2 + nIn + k] = !(w[a] && w[b]);
        }
        out = new bytes((nOut + 7) / 8);
        uint256 base = w.length - nOut;
        for (uint256 i = 0; i < nOut; i++) {
            if (w[base + i]) out[i >> 3] = bytes1(uint8(out[i >> 3]) | uint8(1 << (i & 7)));
        }
    }
}
