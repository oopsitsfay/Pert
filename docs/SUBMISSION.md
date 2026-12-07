# Submission draft

| Form section | Answer |
|---|---|
| Product | Pert is a spending firewall for AI agents and trading bots on X Layer. Users store rules (minimum output, daily cap, token allowlist, expiry) in a vault, and a 146-gate TapeOut circuit checks every trade before any funds move. Blocked trades are recorded on-chain with the reason. |
| Target users | People who let bots, copy-trading tools or AI agents trade for them; DAO and team treasuries using session keys; bot and agent builders who want a verifiable safety badge. |
| How to reach them | X Layer and TapeOut communities on X, Telegram trading-bot groups, partnerships with agent and bot builders, and a "Guarded by TapeOut" badge bots can display. Next: an open integration for wallets and DEX aggregators. |
| Revenue model | A 2 bps protection fee on every approved trade, paid by the solver on top (the user always receives the full approved amount), plus a small one-time setup fee per guard. Later: subscription plans for treasuries that want custom multi-rule circuits. |
| Why pay and keep using | One bad agent trade or hack costs far more than the fees. The guard runs at settlement on every trade, so usage grows with trading volume. Bots that use it can prove their limits are enforced, which wins users. |
| TapeOut features used | A custom guard circuit (52 inputs, 4 outputs, 146 NAND gates) taped out on X Layer processor 0x7315…8F22 and called inside the settlement transaction via `eval`. The netlist was generated and tested against a reference model (343k checks) and against the live processor on a mainnet fork. Every verdict comes from the live circuit and is recorded on-chain (Approved / Blocked events with the raw circuit output), and the frontend reads the circuit directly through `previewTrade`. |
| Circuit details | Processor contract address: `0x73153e5fd2Acac604D49d6ca9fea27b750718F22` Circuit ID: `34` |
| Access link | Live site: https://pertbuild.vercel.app GitHub: https://github.com/oopsitsfay/Pert |
| New this event | Everything: the circuit, contract, bots and frontend were built during the hackathon. |

## Demo video (≤ 3:00)

| Time | Show and say |
|---|---|
| 0:00–0:20 | Problem: bots and AI agents hold your keys, and their limits are just promises. |
| 0:20–0:40 | Pert: your rules become checks in an on-chain circuit nobody can change. Every trade must pass. |
| 0:40–1:50 | Live: save rules → honest trade, all lights green → shady solver, Output red → scam token, Token red → overspend, Cap red → expired, Expiry red. Open a Blocked event on the explorer. (Or run `npm run demo` in a terminal beside the site: the live feed updates as each tx lands.) |
| 1:50–2:20 | How it uses TapeOut: circuit #34 on processor 0x7315…, `processor.eval(circuitId, input)` inside `fill()`, 146 NAND gates, every verdict recorded on-chain. |
| 2:20–2:45 | Users and business model: 2 bps per protected trade, paid by the solver, + setup fee; who it's for. |
| 2:45–3:00 | Roadmap (conditional rules, TapeSend alerts, multi-token caps, SDK) and close. |
