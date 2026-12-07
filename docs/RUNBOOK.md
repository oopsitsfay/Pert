# Runbook: from this repo to a live submission

Deadline: **7 Dec 2026, 23:59 UTC = Tue 8 Dec 00:59 Lagos.** Aim for Mon 23:59 Lagos.

Everything off-chain is built and tested. What's left needs your wallet and keys.

## Costs (checked on mainnet, 6 Dec 2026)

| Item | Cost |
|---|---|
| 146 NANDs | 146 × 0.000001 + 0.00066 protocol fee ≈ **0.00081 OKB** |
| Tape-out fee | **0.0013 OKB** |
| Deploying 3 tokens + vault, registering tokens | ~4.2M gas ≈ 0.0001 OKB (gas price ~0.02 gwei) |
| Setup fee you set for setGuard (default) | 0.0001 OKB (goes back to your treasury) |
| Full demo run (5 scenarios) | < 0.0001 OKB |
| DeWEB container + site upload | ~0.08 OKB (per community projects; check first) |

Budget **~0.1 OKB** in total. Fund the deployer with ~0.01 OKB, user / agent / solver with ~0.002 each, and keep the rest for DeWEB.

## 0. Setup (15 min)

```bash
git clone https://github.com/oopsitsfay/Pert && cd Pert
npm install
curl -L https://foundry.paradigm.xyz | bash && foundryup
npm run circuit:build && npm run circuit:test && npm run contracts:test
cp .env.example .env    # fill in 4 FRESH private keys; never commit .env
```

Use fresh wallets for this demo, not your main wallet. Send OKB on X Layer (chain 196) to each address.

## 1. Rehearse on a fork (optional, 5 min, free)

```bash
anvil --fork-url https://rpc.xlayer.tech     # in another terminal
# NOTE: anvil's default accounts are EIP-7702 delegated on X Layer and break the NAND mint.
#       Use fresh random keys and fund them with: cast rpc anvil_setBalance <addr> 0x56BC75E2D63100000
RPC_URL=http://127.0.0.1:8545 DEPLOYMENT=fork npm run tapeout
RPC_URL=http://127.0.0.1:8545 DEPLOYMENT=fork npm run deploy
RPC_URL=http://127.0.0.1:8545 DEPLOYMENT=fork npm run setup-user
RPC_URL=http://127.0.0.1:8545 DEPLOYMENT=fork FAST_EXPIRY=1 npm run demo
```

## 2. Tape out (PERMANENT)

```bash
npm run tapeout -- --dry     # shows the NAND count, costs and your balance
npm run tapeout              # mints 146 NANDs, tapes out, prints the CIRCUIT ID
```

Then confirm on mainnet that the chain matches the model:

```bash
CIRCUIT_ID=<id> npm run circuit:verify -- 200      # must print "0 mismatches"
```

Write down: **processor address + circuit ID** (saved to `deployments/xlayer.json`).

## 3. Deploy the vault + demo tokens

```bash
npm run deploy        # reads processor + circuitId from deployments/xlayer.json
```

Saves the vault and token addresses. Optional: `TREASURY=0x…` and `SETUP_FEE=0.0001`.

## 4. Run the demo on mainnet

```bash
npm run setup-user    # user mints 1000 dUSDT, saves rules (dOKB only, 500 dUSDT/day), deposits
npm run demo          # all 5 scenarios; the expiry one waits ~65s
```

Every line prints a tx hash: open one APPROVED and one BLOCKED on https://www.oklink.com/x-layer for the video.

## 5. Frontend

```bash
node scripts/web-config.js      # bakes the live addresses into web/config.js
npm run web                     # check http://localhost:8080 (shows "Live · X Layer")
```

Live mode: Connect wallet → "One-time demo setup" (7 small txs) → Save rules → click scenarios.
With "Send real transactions" off, each button asks the real circuit for free (`previewTrade`, an eth_call).
With it on, your wallet posts the intent and fills it (2 txs per scenario).

### Publish on DeWEB

`web/` is four static files, ~31 KB in total. Follow the DeWEB publishing flow from the community launchpad scripts (open a container, optionally bind a `.tape` name, upload the files, open via TapeKit `<circuit>-2-<processor>.tapekit.org`). Addresses seen in community projects (check each on the explorer first):

- DeWEB SiteRegistry `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6`
- DeWEB DomainBinding `0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9`

Fallback if DeWEB fails: any static host (GitHub Pages / Vercel) is a working link; say so in the form.

## 6. Fill in the README `TBD`s, push, record, submit

- README "For judges" table: circuit ID, vault, token addresses, site link.
- Record the video (script in docs/SUBMISSION.md), ≤ 3 min.
- Submit the form (answers in docs/SUBMISSION.md).

## If behind schedule, cut in this order

Live feed → expiry scenario → .tape name → TapeSend alerts.
Never cut: circuit on-chain, contract calling it, blocked vs approved demo, working link.
