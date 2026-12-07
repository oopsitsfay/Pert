// Pert frontend. Plain JS, no dependencies (keeps DeWEB storage small).
// Simulation mode runs the exact taped-out netlist bytes in the browser.
// Live mode asks the real circuit on X Layer through GuardVault.previewTrade (a free eth_call)
// and can send real transactions from the connected wallet.
'use strict';
{ const th = new URLSearchParams(location.search).get('theme'); if (th) document.documentElement.dataset.theme = th; }
{ const th = new URLSearchParams(location.search).get('theme'); if (th) document.documentElement.dataset.theme = th; }
const CFG = window.AEGIS_CONFIG;
const $ = (id) => document.getElementById(id);
const LIVE = !!(CFG.vault && CFG.tokens);
const FAIR_OUT_PER_USDT = 1 / 50; // 1 dOKB = 50 dUSDT
const MIN_UNITS = 200;

// ------------------------------------------------------------------ circuit (gate-level sim)
const NETLIST = (() => {
  const h = CFG.circuit.netlist.slice(2); const g = [];
  for (let i = 0; i < h.length; i += 14) g.push([parseInt(h.slice(i + 2, i + 8), 16), parseInt(h.slice(i + 8, i + 14), 16)]);
  return g;
})();
function encode(f) {
  const b = new Uint8Array(7);
  b[0] = f.outU; b[1] = f.minU; b[2] = f.spentU; b[3] = f.capU;
  b[4] = (f.tokenId & 15) | ((f.allowMask & 15) << 4); b[5] = (f.allowMask >> 4) & 255; b[6] = (f.allowMask >> 12) & 15;
  return b;
}
function wiresFor(bytes) {
  const w = [0, 1];
  for (let i = 0; i < CFG.circuit.nIn; i++) w.push((bytes[i >> 3] >> (i & 7)) & 1);
  for (const [a, c] of NETLIST) w.push(1 - (w[a] & w[c]));
  return w;
}
function evalNetlist(bytes) {
  const w = wiresFor(bytes);
  let v = 0; for (let i = 0; i < CFG.circuit.nOut; i++) v |= w[w.length - CFG.circuit.nOut + i] << i;
  return v;
}

// ------------------------------------------------------------------ circuit visualisation
function makeCells(el, n) { const f = document.createDocumentFragment(); for (let i = 0; i < n; i++) f.appendChild(document.createElement('i')); el.appendChild(f); return [...el.children]; }
const CELLS = {
  inputs: makeCells($('cells-in'), CFG.circuit.nIn),
  gates: makeCells($('cells-gates'), NETLIST.length),
  hero: makeCells($('hero-grid'), 96),
  outs: [...document.querySelectorAll('#cells-out i')],
};
let rippleTimers = [];
function renderCircuit(bytes) {
  rippleTimers.forEach(clearTimeout); rippleTimers = [];
  const w = wiresFor(bytes); const nIn = CFG.circuit.nIn;
  CELLS.inputs.forEach((c, i) => c.classList.toggle('on', w[2 + i] === 1));
  CELLS.gates.forEach((c) => c.classList.remove('on'));
  CELLS.outs.forEach((c) => c.classList.remove('on'));
  const step = 900 / NETLIST.length;
  CELLS.gates.forEach((c, k) => rippleTimers.push(setTimeout(() => c.classList.toggle('on', w[2 + nIn + k] === 1), k * step)));
  rippleTimers.push(setTimeout(() => CELLS.outs.forEach((c, i) => c.classList.toggle('on', w[w.length - 4 + i] === 1)), 950));
}
function idleHero() {
  // A slow shimmer through the gate pattern of a random allowed trade.
  setInterval(() => { CELLS.hero.forEach((c) => c.classList.toggle('on', Math.random() < 0.38)); }, 1400);
}
const hex = (bytes) => '0x' + [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('');
const clamp = (x) => (x > 255 ? 255 : x);

// ------------------------------------------------------------------ rules (UI state)
const TOKENS = { dUSDT: 1, dOKB: 2, dSCAM: 3 };
function rules() {
  let mask = 0;
  if ($('allow-dOKB').checked) mask |= 1 << TOKENS.dOKB;
  if ($('allow-dSCAM').checked) mask |= 1 << TOKENS.dSCAM;
  const capUnits = Math.max(1, Math.min(254, Math.floor(Number($('cap').value) / CFG.spendUnit)));
  return { mask, capUnits, slip: Number($('slip').value) / 100, agent: $('agent').value.trim() };
}
$('cap').addEventListener('input', () => { $('cap-units').textContent = rules().capUnits; renderMeta(); });

// Scenario -> intent + offered amount (amounts in whole tokens).
function scenario(name, r) {
  const amountIn = name === 'overcap' ? 600 : 100;
  const tokenOut = name === 'scam' ? 'dSCAM' : 'dOKB';
  const fair = amountIn * FAIR_OUT_PER_USDT;
  const minOut = fair * (1 - r.slip);
  const amountOut = name === 'shady' ? minOut * 0.98 : fair;
  return { name, amountIn, tokenOut, minOut, amountOut, expired: name === 'expired' };
}

// ------------------------------------------------------------------ simulation state
const sim = { spent: 0, balance: 1000, saved: null };
function setBar(spent, cap) { $('spent-bar').style.width = Math.min(100, (100 * spent) / Math.max(1, cap)) + '%'; }
function renderMeta() {
  const r = sim.saved || rules();
  $('spent').textContent = `${sim.spent} / ${r.capUnits} units`; setBar(sim.spent, r.capUnits);
  $('balance').textContent = `${sim.balance} dUSDT`;
}

// ------------------------------------------------------------------ lights
function show({ out, expired, input, fields, source, tx, label }) {
  const allow = (out & 1) === 1 && !expired;
  const set = (id, pass) => { const el = $(id); el.classList.toggle('pass', pass); el.classList.toggle('fail', !pass); };
  set('l-output', !(out & 2)); set('l-cap', !(out & 4)); set('l-token', !(out & 8)); set('l-expiry', !expired);
  $('allow-bit').textContent = out & 1;
  $('out-bits').textContent = [0, 1, 2, 3].map((i) => (out >> i) & 1).join('');
  const reasons = [out & 2 && 'output', out & 4 && 'cap', out & 8 && 'token', expired && 'expired'].filter(Boolean);
  $('verdict').className = 'verdict ' + (allow ? 'pass' : 'fail');
  $('verdict-text').textContent = allow ? 'APPROVED: trade settles' : `BLOCKED: ${reasons.join(' + ')}${(out & 1) && expired ? ' (circuit said 1, contract blocked)' : ''}`;
  if (input) { $('in-hex').textContent = hex(input); renderCircuit(input); window.lastInput = input; }
  if (fields) $('in-fields').textContent = `out=${fields.outU} min=${fields.minU} spent=${fields.spentU} cap=${fields.capU} token=${fields.tokenId} mask=0b${fields.allowMask.toString(2).padStart(16, '0')}`;
  $('tx-link').innerHTML = tx ? `<a href="${CFG.explorer}/tx/${tx}" target="_blank" rel="noopener">View on explorer ↗</a>` : '';
  feed(allow, label, reasons, source, tx);
}
function feed(ok, label, reasons, source, tx) {
  const ol = $('feed'); const e = ol.querySelector('.empty'); if (e) e.remove();
  const li = document.createElement('li');
  li.innerHTML = `<span class="${ok ? 'tagok' : 'tagno'}">${ok ? 'APPROVED' : 'BLOCKED'}</span><span>${label}</span>` +
    (ok ? '' : `<span class="tagno">${reasons.join(', ')}</span>`) +
    `<span class="src">${tx ? `<a href="${CFG.explorer}/tx/${tx}" target="_blank" rel="noopener">${source}</a>` : source}</span>`;
  if (tx) li.dataset.tx = tx;
  ol.prepend(li);
  while (ol.children.length > 40) ol.lastChild.remove();
}

// ------------------------------------------------------------------ simulation mode
function runSim(name) {
  const r = sim.saved || rules();
  const s = scenario(name, r);
  const units = Math.ceil(s.amountIn / CFG.spendUnit);
  const fields = {
    outU: clamp(Math.floor((s.amountOut * MIN_UNITS) / s.minOut + 1e-9)), minU: MIN_UNITS,
    spentU: clamp(sim.spent + units), capU: r.capUnits, tokenId: TOKENS[s.tokenOut], allowMask: r.mask,
  };
  const input = encode(fields);
  const out = evalNetlist(input);
  const allow = (out & 1) && !s.expired;
  if (allow) { sim.spent += units; sim.balance -= s.amountIn; }
  renderMeta();
  show({ out, expired: s.expired, input, fields, source: 'simulated', label: label(s) });
}
const label = (s) => `${s.name}: ${s.amountIn} dUSDT → ${+s.amountOut.toFixed(4)} ${s.tokenOut} (min ${+s.minOut.toFixed(4)})`;

// ------------------------------------------------------------------ chain helpers (no library)
const SEL = {
  setGuard: '6bc6a0a8', deposit: '47e7ef24', postIntent: '827d18e9', fill: '3c29fc43', previewTrade: 'a89b70ec',
  guards: '6b462151', balances: 'c23f001f', spentToday: '8aeac501', setupFee: 'a40b56b9', mint: '40c10f19',
  approve: '095ea7b3', balanceOf: '70a08231', allowance: 'dd62ed3e',
};
const TOPIC = {
  Approved: '0xde5d83ebe34c358c0111e3085f9a08c9d0b34ebd191829aa1482093159a0f47d',
  Blocked: '0x33d6a368dea47a9c8292c7d5290dec7d84de9da5c31c16d170683bfbca6880b6',
  IntentPosted: '0xe70699e45f58130a9ec53d3f0122f0485dfda3b497700395d21608a05a5d14b7',
};
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addrWord = (a) => a.toLowerCase().replace('0x', '').padStart(64, '0');
const data = (fn, ...words) => '0x' + SEL[fn] + words.join('');
const units = (x, dec) => BigInt(Math.round(x * 1e6)) * 10n ** BigInt(dec) / 1000000n;
const words = (h) => (h.replace('0x', '').match(/.{64}/g) || []).map((w) => BigInt('0x' + w));

async function rpc(method, params) {
  const r = await fetch(CFG.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
  return j.result;
}
const call = (to, d) => rpc('eth_call', [{ to, data: d }, 'latest']);
let account = null;
async function sendTx(to, d, value = 0n) {
  const hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from: account, to, data: d, value: '0x' + value.toString(16) }] });
  for (let i = 0; i < 90; i++) {
    const rc = await rpc('eth_getTransactionReceipt', [hash]);
    if (rc) { if (rc.status !== '0x1') throw new Error('transaction reverted ' + hash); return rc; }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('timed out waiting for ' + hash);
}

// ------------------------------------------------------------------ live mode
const T = CFG.tokens || {};
async function liveUser() { return account || null; }

async function refreshLive() {
  const u = await liveUser(); if (!u) return;
  const [g, spent, bal] = await Promise.all([
    call(CFG.vault, data('guards', addrWord(u))), call(CFG.vault, data('spentToday', addrWord(u))),
    call(CFG.vault, data('balances', addrWord(u), addrWord(T.dUSDT.address))),
  ]);
  const gw = words(g); // agent, baseToken, allowMask, capUnits, active, day, spendUnit, spentUnits
  const cap = Number(gw[3]);
  $('spent').textContent = gw[4] ? `${words(spent)[0]} / ${cap} units` : 'no rules saved yet';
  setBar(Number(words(spent)[0]), cap);
  $('balance').textContent = `${Number(words(bal)[0]) / 1e6} dUSDT`;
  if (gw[4]) {
    const mask = Number(gw[2]);
    $('allow-dOKB').checked = !!(mask & (1 << 2)); $('allow-dSCAM').checked = !!(mask & (1 << 3));
    $('cap').value = cap * CFG.spendUnit; $('cap-units').textContent = cap;
    $('agent').value = '0x' + gw[0].toString(16).padStart(40, '0');
  }
}

async function runLive(name) {
  const u = await liveUser();
  if (!u) { $('rules-note').textContent = 'Connect a wallet first (live mode reads your saved rules).'; return; }
  const s = scenario(name, rules());
  const tokOut = T[s.tokenOut];
  const amountIn = units(s.amountIn, 6), minOut = units(s.minOut, tokOut.decimals), amountOut = units(s.amountOut, tokOut.decimals);

  if (!$('send-tx').checked) {
    // Free check: ask the real circuit through the vault (eth_call, no gas).
    const r = await call(CFG.vault, data('previewTrade', addrWord(u), word(amountIn), addrWord(tokOut.address), word(minOut), word(amountOut)));
    const w = words(r); const out = Number(w[2]);
    const inp = r.replace('0x', '').slice(64 * 5, 64 * 5 + 14);
    const input = Uint8Array.from(inp.match(/.{2}/g).map((x) => parseInt(x, 16)));
    show({ out, expired: s.expired, input, fields: decodeFields(input), source: `preview · circuit #${CFG.circuitId}`, label: label(s) });
    return;
  }
  // Real transactions: first show what the circuit will see (free preview), then post the intent and fill it.
  const pv = await call(CFG.vault, data('previewTrade', addrWord(u), word(amountIn), addrWord(tokOut.address), word(minOut), word(amountOut)));
  const pvIn = Uint8Array.from(pv.replace('0x', '').slice(64 * 5, 64 * 5 + 14).match(/.{2}/g).map((x) => parseInt(x, 16)));
  $('in-hex').textContent = hex(pvIn); renderCircuit(pvIn); window.lastInput = pvIn;
  const f = decodeFields(pvIn);
  $('in-fields').textContent = `out=${f.outU} min=${f.minU} spent=${f.spentU} cap=${f.capU} token=${f.tokenId} mask=0b${f.allowMask.toString(2).padStart(16, '0')}`;
  const block = await rpc('eth_getBlockByNumber', ['latest', false]);
  const now = BigInt(block.timestamp);
  const deadline = s.expired ? now + 20n : now + 3600n;
  note(`Posting intent (${name})…`);
  await sendTx(CFG.vault, data('postIntent', addrWord(u), word(amountIn), addrWord(tokOut.address), word(minOut), word(deadline)));
  const logs = await rpc('eth_getLogs', [{ address: CFG.vault, topics: [TOPIC.IntentPosted], fromBlock: '0x' + (BigInt(block.number) - 1n).toString(16), toBlock: 'latest' }]);
  const id = BigInt(logs[logs.length - 1].topics[1]);
  if (s.expired) { note('Waiting 25s for the deadline to pass…'); await new Promise((r) => setTimeout(r, 25000)); }
  note(`Filling intent #${id}…`);
  const rc = await sendTx(CFG.vault, data('fill', word(id), word(amountOut)));
  const ev = rc.logs.find((l) => l.topics[0] === TOPIC.Approved || l.topics[0] === TOPIC.Blocked);
  const w = words(ev.data);
  const approved = ev.topics[0] === TOPIC.Approved;
  const out = Number(w[2]); // circuitOut (both events: amountOut, fee|reasons, circuitOut)
  const reasons = approved ? 0 : Number(w[1]);
  show({ out, expired: !!(reasons & 8), source: `tx · intent #${id}`, tx: rc.transactionHash, label: label(s) });
  note('');
  refreshLive();
}
function decodeFields(b) {
  return { outU: b[0], minU: b[1], spentU: b[2], capU: b[3], tokenId: b[4] & 15, allowMask: (b[4] >> 4) | (b[5] << 4) | ((b[6] & 15) << 12) };
}
const note = (t) => { $('rules-note').textContent = t; };

async function saveLive() {
  const r = rules(); const u = account;
  const agent = r.agent || u;
  const g = words(await call(CFG.vault, data('guards', addrWord(u))));
  const fee = g[4] ? 0n : words(await call(CFG.vault, data('setupFee')))[0];
  note('Confirm setGuard in your wallet…');
  const rc = await sendTx(CFG.vault, data('setGuard', addrWord(T.dUSDT.address), word(r.mask), word(r.capUnits), word(units(CFG.spendUnit, 6)), addrWord(agent)), fee);
  note('Rules saved on-chain.'); feedNote(rc.transactionHash);
  refreshLive();
}
const feedNote = (tx) => { $('tx-link').innerHTML = `<a href="${CFG.explorer}/tx/${tx}" target="_blank" rel="noopener">Rules tx ↗</a>`; };

async function demoSetup() {
  const u = account; const max = 'f'.repeat(64);
  const steps = [
    ['Mint 1000 dUSDT', T.dUSDT.address, data('mint', addrWord(u), word(units(1000, 6)))],
    ['Approve vault for dUSDT', T.dUSDT.address, data('approve', addrWord(CFG.vault), max)],
    ['Deposit 1000 dUSDT', CFG.vault, data('deposit', addrWord(T.dUSDT.address), word(units(1000, 6)))],
    ['Mint dOKB (to act as solver)', T.dOKB.address, data('mint', addrWord(u), word(units(1000, 18)))],
    ['Approve vault for dOKB', T.dOKB.address, data('approve', addrWord(CFG.vault), max)],
    ['Mint dSCAM', T.dSCAM.address, data('mint', addrWord(u), word(units(1000, 18)))],
    ['Approve vault for dSCAM', T.dSCAM.address, data('approve', addrWord(CFG.vault), max)],
  ];
  for (const [t, to, d] of steps) { note(t + '…'); await sendTx(to, d); }
  note('Demo setup done. Save your rules, then tick "Send real transactions".');
  refreshLive();
}

async function pollFeed() {
  // Shows every APPROVED / BLOCKED on the vault, including the bot scripts' trades.
  // The public X Layer RPC allows at most 100 blocks per eth_getLogs, so scan in 100-block chunks.
  const seen = new Set();
  let next = null;
  const getLogs = (from, to) => rpc('eth_getLogs', [{ address: CFG.vault, topics: [[TOPIC.Approved, TOPIC.Blocked]], fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) }]);
  const scan = async (from, to) => {
    const ranges = [];
    for (let f = from; f <= to; f += 100n) ranges.push([f, f + 99n > to ? to : f + 99n]);
    const all = [];
    for (let i = 0; i < ranges.length; i += 10) {
      const res = await Promise.all(ranges.slice(i, i + 10).map(([a, b]) => getLogs(a, b)));
      res.forEach((r) => all.push(...r));
    }
    return all;
  };
  const tick = async () => {
    try {
      const latest = BigInt(await rpc('eth_blockNumber', []));
      if (next === null) {
        const lookback = latest > 20000n ? latest - 20000n : 0n; // first load: up to ~20k blocks back
        const dep = CFG.deployBlock ? BigInt(CFG.deployBlock) : lookback;
        next = dep > lookback ? dep : lookback;
      }
      if (latest < next) return;
      const logs = await scan(next, latest);
      for (const l of logs) {
        const k = l.transactionHash + l.logIndex; if (seen.has(k)) continue; seen.add(k);
        if (document.querySelector(`[data-tx="${l.transactionHash}"]`)) continue;
        const ok = l.topics[0] === TOPIC.Approved; const w = words(l.data); const id = BigInt(l.topics[1]);
        const r = ok ? 0 : Number(w[1]);
        const reasons = ['output', 'cap', 'token', 'expired'].filter((_, i) => (r >> i) & 1);
        feed(ok, `intent #${id} · solver ${('0x' + l.topics[2].slice(26)).slice(0, 8)}…`, reasons, 'on-chain', l.transactionHash);
      }
      next = latest + 1n;
    } catch (e) { /* RPC hiccup: try again next tick */ }
  };
  await tick(); setInterval(tick, 6000);
}

async function connect() {
  if (!window.ethereum) { note('No wallet found. Install OKX Wallet or MetaMask.'); return; }
  [account] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x' + CFG.chainId.toString(16) }] });
  } catch (e) {
    if (e.code === 4902) await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: '0xc4', chainName: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: ['https://rpc.xlayer.tech'], blockExplorerUrls: [CFG.explorer] }] });
  }
  $('connect').textContent = account.slice(0, 6) + '…' + account.slice(-4);
  if (!$('agent').value) $('agent').placeholder = account;
  refreshLive();
}

// ------------------------------------------------------------------ wiring
const busy = async (fn) => {
  document.querySelectorAll('button').forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) { note(e.message || String(e)); } finally { document.querySelectorAll('button').forEach((b) => (b.disabled = false)); }
};
document.querySelectorAll('.sc').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.sc').forEach((x) => x.classList.remove('active')); b.classList.add('active');
  busy(() => (LIVE ? runLive(b.dataset.s) : Promise.resolve(runSim(b.dataset.s))));
}));
$('save').addEventListener('click', () => busy(async () => {
  if (LIVE) { if (!account) await connect(); if (account) await saveLive(); return; }
  sim.saved = rules(); renderMeta(); note(`Rules saved (simulation): cap ${sim.saved.capUnits} units, mask 0b${sim.saved.mask.toString(2).padStart(16, '0')}`);
}));
$('reset').addEventListener('click', () => { sim.spent = 0; sim.balance = 1000; renderMeta(); $('feed').innerHTML = '<li class="empty">No trades yet. Run a scenario.</li>'; });
$('connect').addEventListener('click', () => busy(connect));
$('demo-setup').addEventListener('click', () => busy(async () => { if (!account) await connect(); await demoSetup(); }));

$('cid').textContent = CFG.circuitId ? '#' + CFG.circuitId : 'not taped out yet';
$('hero-cid').textContent = CFG.circuitId ? '#' + CFG.circuitId : 'pending';
if (!LIVE) $('hero-mode').textContent = 'Simulation mode';
$('proc').textContent = CFG.processor || '–';
$('vault').textContent = CFG.vault || 'not deployed yet';
$('stat-gates').textContent = $('gate-count').textContent = NETLIST.length;
document.querySelectorAll('.addr-actions[data-for]').forEach((box) => {
  const v = $(box.dataset.for).textContent; if (!v.startsWith('0x')) return;
  box.innerHTML = `<button class="mini" type="button">Copy</button><a class="mini" href="${CFG.explorer}/address/${v}" target="_blank" rel="noopener">Explorer ↗</a>`;
  box.querySelector('button').addEventListener('click', (e) => { navigator.clipboard.writeText(v); e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy'), 1200); });
});
if (CFG.processor && CFG.circuitId) {
  $('verify-cmd').textContent = `# the circuit on-chain: ${CFG.circuit.nIn} inputs, ${CFG.circuit.nOut} outputs, ${NETLIST.length} NAND gates
cast call ${CFG.processor} "circuitInfo(uint256)(uint256,uint256,uint256,uint256)" ${CFG.circuitId} --rpc-url https://rpc.xlayer.tech
` + (CFG.vault ? `
# the vault calls exactly that circuit
cast call ${CFG.vault} "circuitId()(uint256)" --rpc-url https://rpc.xlayer.tech` : '');
}
idleHero();
if (LIVE) {
  document.body.classList.add('is-live');
  $('mode').textContent = 'Live · X Layer'; $('mode').classList.add('live');
  $('gate-src').textContent = `Live on X Layer. Every verdict comes from circuit #${CFG.circuitId} on the TapeOut processor, through the vault. Connect a wallet to check trades against your own rules.`;
  pollFeed();
} else {
  $('gate-src').textContent = `Simulation: the ${CFG.circuit.gates}-gate circuit runs in your browser from the exact netlist bytes that are taped out.`;
}
renderMeta();
