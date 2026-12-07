# Pert

**Hard spending limits for AI agents and trading bots on X Layer, with the rules locked into an on-chain TapeOut circuit nobody can change.**

> Hackathon prototype for TapeOut Accelerate. Not audited. Demo tokens only (dUSDT, dOKB, dSCAM have no value).

People let bots, copy-trading tools and AI agents trade for them, and today the only protection is the bot's promise to behave. Pert puts a guard between the agent and the money. The user stores rules in the `GuardVault` contract. Every fill a solver offers is checked by a NAND circuit taped out on an X Layer processor. If any rule is broken, nothing moves, and a `Blocked` event records why.

| Check | Enforced by | Stops |
|---|---|---|
| 1. Minimum output | Circuit | A solver underpaying the user (bad price, hidden slippage, skimming) |
| 2. Daily spend cap | Circuit | A rogue or hacked agent draining the wallet, in one trade or many |
| 3. Token allowlist | Circuit | The agent buying scam or unapproved tokens |
| 4. Expiry | Contract | Old intents being filled later at a stale price |

## For judges: deployment

| | |
|---|---|
| Processor | `0x73153e5fd2Acac604D49d6ca9fea27b750718F22` (Genesis CPU X, X Layer chain 196) |
| Circuit ID | `34` (tape-out tx `0x38c3d824f066770d2c96415a860353b69ac8b6d00bd94d743aaee1fb17687d62`) |
| GuardVault | `0x80b4CE03a73CCa61b0FFb4Cbb1814F2ADe81d1e7` |
| Demo tokens | dUSDT `0x5Dccb6C4FE7299b1169b0b6781559422d10bf70d` · dOKB `0xa346DeF8122aC26122A2e1954E015D2fb8cbdf80` · dSCAM `0x1de87EC59cA5f54d9598C844e5155536d7947cBc` |
| Live site | https://pertbuild.vercel.app |

### Verify it yourself

```bash
# 1. The circuit on-chain: 52 inputs, 4 outputs, 146 NAND gates
cast call 0x73153e5fd2Acac604D49d6ca9fea27b750718F22 "circuitInfo(uint256)(uint256,uint256,uint256,uint256)" <CIRCUIT_ID> --rpc-url https://rpc.xlayer.tech
# 2. The taped-out netlist equals the one this repo builds
cast call 0x73153e5fd2Acac604D49d6ca9fea27b750718F22 "netlist(uint256)(bytes)" <CIRCUIT_ID> --rpc-url https://rpc.xlayer.tech
cat circuit/out/guard.netlist.hex
# 3. eval() on-chain matches the reference model on random + edge inputs
PROCESSOR=0x73153e5fd2Acac604D49d6ca9fea27b750718F22 CIRCUIT_ID=<CIRCUIT_ID> node circuit/verify-onchain.js 200
# 4. The vault calls that circuit
cast call <VAULT> "circuitId()(uint256)" --rpc-url https://rpc.xlayer.tech
```

### Mainnet demo run (vault `0x80b4…d1e7`, circuit 34)

| Intent | Scenario | Result | Tx |
|---|---|---|---|
| #0 | Honest solver | APPROVED | [0xa547b252…](https://www.oklink.com/x-layer/tx/0xa547b2521e0839c693f10bfdc235dada87d69ff022f890a82b1a7a39728a59fc) |
| #1 | Shady solver, 2% under minimum | BLOCKED (output) | [0x3a540c39…](https://www.oklink.com/x-layer/tx/0x3a540c3962d01f8db148c5ce5dcd6a7017e886f6943868eacecacbc25df58f60) |
| #1 | Same intent, then an honest solver | APPROVED | [0xc4c55234…](https://www.oklink.com/x-layer/tx/0xc4c55234b7e52107176a8521e1867858242d2177df290b2a3a0cc7e1ccd8aa8c) |
| #2 | Rogue agent buys dSCAM | BLOCKED (token) | [0x1ae6055d…](https://www.oklink.com/x-layer/tx/0x1ae6055d7118c99c50ce875864a93dacbf68ac775b56d5ad83b109039ef9647e) |
| #3 | Rogue agent spends 600 dUSDT (cap 500/day) | BLOCKED (cap) | [0x64b70a9c…](https://www.oklink.com/x-layer/tx/0x64b70a9cc823a61f90173ff4e62421231b1d100f55214fab174d9bef2e0328d1) |
| #4 | Intent filled after its deadline | BLOCKED (expired) | [0x9849fba3…](https://www.oklink.com/x-layer/tx/0x9849fba3df7b296b82da00e7d8854f9848fbf9b5b7f8a2b8dad14a58d3b3eebb) |

## How it works

```
user ── setGuard(rules) ──► GuardVault ◄── postIntent ── agent
                               │  ▲
                 fill(id, out) │  │ ALLOW + reason bits
               solver ────────►│  │
                               ▼  │
                 processor.eval(circuitId, 7-byte input)   ← TapeOut circuit on X Layer
```

1. The user deposits dUSDT and saves rules: allowed tokens, a daily cap, and the agent's address. Only the user can withdraw.
2. The agent posts an intent: sell X dUSDT, want at least Y of token T, before time D.
3. A solver calls `fill(id, amountOut)`. The vault reads the user's **stored** rules (the solver never supplies them), scales the values to 8 bits and calls the circuit with `eval`.
4. ALLOW: the user gets the full `amountOut`, the solver gets the dUSDT and pays a 2 bps fee on top. BLOCK: nothing moves; `Blocked(id, solver, amountOut, reasons, circuitOut)` is emitted. The intent stays open, so an honest solver can still fill it.

### Circuit (52 inputs → 4 outputs, 146 NAND gates)

| Bits | Input | | Bit | Output |
|---|---|---|---|---|
| 0–7 | `out_units` = floor(amountOut × 200 / minOut), max 255 | | 0 | ALLOW = A ∧ B ∧ C |
| 8–15 | `min_units` = 200 | | 1 | FAIL_OUTPUT = ¬A, A = out ≥ min |
| 16–23 | `spent_after` today incl. this trade, max 255 | | 2 | FAIL_CAP = ¬B, B = spent ≤ cap |
| 24–31 | `cap_units` (1–254) | | 3 | FAIL_TOKEN = ¬C, C = mask[token] |
| 32–35 | `token_id` from the vault's registry (0 = unknown) | | | |
| 36–51 | `allow_mask` (bit n = token n allowed; bit 0 always 0) | | | |

The scaling is exact: `out_units ≥ 200` exactly when `amountOut ≥ minOut`. Spend is clamped to 255, and the cap is at most 254, so a huge trade can't wrap around and pass.

Gates: two 8-bit ripple comparators (x ≥ y as the carry-out of x + ¬y + 1, 5 NANDs per bit), a 16:1 mux tree for the allowlist (49 NANDs), then the output logic. See `circuit/build.js`.

### TapeOut processor format (checked against mainnet)

We worked out the format by reading circuit #10's netlist from the processor and comparing our simulator with live `eval` results. We then tested multi-byte inputs on circuit #14 (14/14 random inputs matched LSB-first, 5/14 MSB-first).

- Netlist: 7 bytes per NAND gate, `[0x00][wire a: 3 bytes BE][wire b: 3 bytes BE]`.
- Wires: 0 = constant 0, 1 = constant 1, `2 … 2+nIn-1` = inputs, then one new wire per gate.
- Outputs: the last `nOut` wires; output bit i → byte i/8, bit i%8.
- Input bit i → byte i/8, bit i%8 (LSB first).
- `tapeout(bytes netlist, uint32 nIn, uint32 nOut)` costs `TAPEOUT_FEE` (0.0013 OKB) and burns one NAND (ERC-1155 id 0 on the processor's `transistorsContract`) per gate. NANDs are minted with `mint(0, n)` for `n × mintPrice + protocolFee` (0.000001 OKB each + 0.00066 OKB).
- `nextId()` returns the **latest** circuit ID, not the next one. `scripts/tapeout.js` reads the ID from the mint event instead.

## Repo layout

```
circuit/    model.js (reference model), netlist.js (format + simulator), build.js (generator),
            test.js (343k checks vs the model), verify-onchain.js (live eval vs model)
contracts/  src/GuardVault.sol, src/DemoToken.sol; test/ (20 Foundry tests running the real netlist
            through a Solidity copy of the processor's logic)
scripts/    tapeout.js, deploy.js, web-config.js, serve.js
bots/       agent.js, honest-solver.js, shady-solver.js, setup-user.js, demo.js (all scenarios end to end)
web/        index.html, app.js, style.css, config.js (static, no framework, ~31 KB)
docs/       RUNBOOK.md (step-by-step to mainnet), SUBMISSION.md (form answers, video script)
```

## Run it

```bash
npm install
npm run circuit:build && npm run circuit:test       # netlist + 343,348 checks against the model
npm run contracts:test                               # needs Foundry
npm run web                                          # http://localhost:8080, simulation mode
```

Going live on X Layer: see [docs/RUNBOOK.md](docs/RUNBOOK.md).

## Test results

- `circuit/test.js`: 343,348 checks, 0 failures (both comparators over every 256×256 pair, every token ID against every mask bit, edge-value cross product, 200k random inputs).
- Rehearsal on a fork of X Layer mainnet: minted 146 NANDs, taped out on the real processor (fork circuit #33), and 300/300 `eval` results matched the model.
- `forge test`: 20/20 pass.
- `bots/demo.js` on the fork, against the real processor: all 6 checks pass (honest → APPROVED; shady → BLOCKED output, then honest fill of the same intent → APPROVED; scam → BLOCKED token; over cap → BLOCKED cap; expired → BLOCKED expired). Gas per `fill`: about 424k blocked, 490–580k approved.

## Roadmap

- Conditional rules ("only trade if the price is above X").
- TapeSend alerts whenever a trade is blocked.
- Caps across many tokens (needs a price feed), per-user custom circuits, an SDK for agent builders and wallets.
- The same verification approach for group trades between several users.

## Credits

Built during TapeOut Accelerate. The processor format was worked out from public on-chain data; no third-party code is copied. Thanks to the TapeOut community projects whose deployed circuits made that possible.

MIT licence.
