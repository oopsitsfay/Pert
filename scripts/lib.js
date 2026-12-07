'use strict';
const fs = require('fs');
const path = require('path');
const { createPublicClient, createWalletClient, http, defineChain, parseEventLogs } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');

// Minimal .env loader (no dependency).
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const RPC_URL = process.env.RPC_URL || 'https://rpc.xlayer.tech';
const xlayer = defineChain({
  id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: 'OKLink', url: 'https://www.oklink.com/x-layer' } },
});

const pub = createPublicClient({ chain: xlayer, transport: http(RPC_URL) });

function wallet(envName, fallback) {
  const key = process.env[envName] || (fallback && process.env[fallback]);
  if (!key) throw new Error(`set ${envName} in .env`);
  const account = privateKeyToAccount(key);
  return createWalletClient({ account, chain: xlayer, transport: http(RPC_URL) });
}

function artifact(name) {
  // Fresh Foundry build if present, else the committed copy (so deploying needs no Foundry).
  const built = path.join(__dirname, '..', 'contracts', 'out', `${name}.sol`, `${name}.json`);
  const committed = path.join(__dirname, '..', 'contracts', 'artifacts', `${name}.sol`, `${name}.json`);
  const p = fs.existsSync(built) ? built : committed;
  if (!fs.existsSync(p)) throw new Error(`missing ${p}: run "npm run contracts:build" first`);
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object };
}

const DEPLOY_FILE = path.join(__dirname, '..', 'deployments', `${process.env.DEPLOYMENT || 'xlayer'}.json`);
function loadDeployment() {
  return fs.existsSync(DEPLOY_FILE) ? JSON.parse(fs.readFileSync(DEPLOY_FILE, 'utf8')) : {};
}
function saveDeployment(patch) {
  const d = { ...loadDeployment(), ...patch };
  fs.mkdirSync(path.dirname(DEPLOY_FILE), { recursive: true });
  fs.writeFileSync(DEPLOY_FILE, JSON.stringify(d, null, 2) + '\n');
  return d;
}

async function send(w, req, label) {
  const hash = await w.writeContract({ account: w.account, ...req });
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`${label || req.functionName} reverted: ${hash}`);
  return rc;
}

const REASONS = ['OUTPUT', 'CAP', 'TOKEN', 'EXPIRED'];
const reasonText = (r) => REASONS.filter((_, i) => (r >> i) & 1).join(' + ') || 'none';

module.exports = { pub, wallet, artifact, xlayer, loadDeployment, saveDeployment, send, parseEventLogs, reasonText, RPC_URL, DEPLOY_FILE };
