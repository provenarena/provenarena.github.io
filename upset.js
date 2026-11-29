// The Upset Burn. Everything on this page is read from Robinhood Chain and from the arena's public round data.
//   pot  = 10% of every creator fee Pons has credited to the arena wallet  −  ETH already spent on pot burns
//   due  = an upset round settled since the last pot burn, or 24 hours passed without one
//   burn = one transaction from the arena wallet: buy PROVEN on the Pons curve with the pot, recipient = dead address
import { encodeFunctionData, decodeFunctionResult, parseAbi, toHex } from "/viem.min.js";

const LIVE_FROM = Date.parse("2026-11-29T09:00:00Z") / 1000; // the rule applies from this moment
const RPC = "https://rpc.mainnet.chain.robinhood.com", CHAIN = 4663, EXP = "https://robinhoodchain.blockscout.com";
const TOKEN = "0x9d0bc8f9a8952aeb8d5f275dbf1e475c5e56b2cd", ARENA = "0xfd66dbb5e56f323041788a699f7f5bc89406447a";
const CURVE = "0x74b516ef044d9d62f8f00b2689e4abf47dee8cb1", ESCROW = "0xd3afeb2a57f70ef218aa82451c51b2fb0416ac9e";
const DEAD = "0x000000000000000000000000000000000000dead", FROM_BLOCK = 125558416, SHARE = 10n; // percent
const CREDITED = "0x4e45da441832cf53bdaa69235704fc0575e68210f459ee1562911024b12967d5";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ABI = parseAbi(["function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) payable returns (uint256)", "function claim() returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
const $ = (id) => document.getElementById(id);
const pad = (a) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
const eth = (w) => (Number(w) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 5 });
const tok = (w) => Math.round(Number(w / 10n ** 14n) / 1e4).toLocaleString("en-US");
const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
const when = (t) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

async function rpc(method, params) {
  for (let k = 0; k < 6; k++) {
    const j = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
    if (j.error?.code === 429) { await new Promise((r) => setTimeout(r, 1500 * (k + 1))); continue; }
    if (j.error) { const e = new Error(j.error.message); e.data = j.error.data; throw e; }
    return j.result;
  }
  throw new Error("RPC busy, try again in a minute");
}
async function logs(filter) {
  const head = parseInt(await rpc("eth_blockNumber", []), 16), out = [];
  for (let a = FROM_BLOCK; a <= head; a += 29000) out.push(...(await rpc("eth_getLogs", [{ ...filter, fromBlock: "0x" + a.toString(16), toBlock: "0x" + Math.min(head, a + 28999).toString(16) }])));
  return out;
}
const blockTime = async (bn) => parseInt((await rpc("eth_getBlockByNumber", [bn, false])).timestamp, 16);

let S = null;
async function load() {
  const [credits, toDead, upsetsFile] = await Promise.all([
    logs({ address: ESCROW, topics: [CREDITED, pad(ARENA)] }),
    logs({ address: TOKEN, topics: [TRANSFER, pad(CURVE), pad(DEAD)] }),
    fetch("/data/upsets.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { upsets: [] })).catch(() => ({ upsets: [] })),
  ]);
  const fees = credits.reduce((s, l) => s + BigInt("0x" + l.data.slice(2, 66)), 0n);
  const burns = [];
  const seen = new Set();
  for (const l of toDead) {
    if (seen.has(l.transactionHash + l.logIndex)) continue; seen.add(l.transactionHash + l.logIndex);
    const tx = await rpc("eth_getTransactionByHash", [l.transactionHash]);
    if (tx.from.toLowerCase() !== ARENA || (tx.to || "").toLowerCase() !== CURVE) continue; // only pot burns, made by the arena wallet through the curve
    burns.push({ tx: l.transactionHash, block: parseInt(l.blockNumber, 16), t: await blockTime(l.blockNumber), eth: BigInt(tx.value), tokens: BigInt(l.data) });
  }
  burns.sort((a, b) => a.block - b.block);
  const upsets = (upsetsFile.upsets || []).map((u) => ({ ...u, t: Date.parse(u.settledAt) / 1000 })).filter((u) => u.t >= LIVE_FROM);
  // label each pot burn by what triggered it
  let prev = LIVE_FROM;
  for (const b of burns) { const u = upsets.filter((x) => x.t > prev && x.t <= b.t); b.reason = u.length ? `upset · round #${u.at(-1).id}` : "24-hour rule"; prev = b.t; }
  const spent = burns.reduce((s, b) => s + b.eth, 0n), share = (fees * SHARE) / 100n, pot = share > spent ? share - spent : 0n;
  const lastAt = Math.max(LIVE_FROM, burns.length ? burns.at(-1).t : 0), now = Date.now() / 1000;
  const pending = upsets.filter((u) => u.t > lastAt);
  const due = pot > 0n && now >= LIVE_FROM && (pending.length > 0 || now - lastAt >= 86400);
  const claimable = BigInt(await rpc("eth_call", [{ to: ESCROW, data: encodeFunctionData({ abi: ABI, functionName: "balanceOf", args: [ARENA] }) }, "latest"]));
  S = { fees, share, spent, pot, burns, upsets, pending, lastAt, due, claimable, now };
}

function render() {
  const s = S, el = $("upset");
  const next = s.pending.length ? `upset in round #${s.pending.at(-1).id} · burn due now` : s.now < LIVE_FROM ? `rule starts ${when(LIVE_FROM)}` : `24-hour rule at ${when(s.lastAt + 86400)}`;
  el.innerHTML = `
    <div class="card bscore">
      <div class="bs"><small>Burn pot</small><b class="mono">${eth(s.pot)}</b><span>ETH waiting to buy and burn PROVEN</span></div>
      <div class="bs"><small>Creator fees so far</small><b class="mono">${eth(s.fees)}</b><span>ETH · 10% of it = ${eth(s.share)}</span></div>
      <div class="bs"><small>Pot burns</small><b class="mono">${s.burns.length}</b><span>${s.burns.length ? tok(s.burns.reduce((a, b) => a + b.tokens, 0n)) + " PROVEN out" : "none yet"}</span></div>
      <div class="bs"><small>Next burn</small><b class="mono" style="font-size:20px;white-space:normal">${s.due ? "due now" : "waiting"}</b><span>${next}</span></div>
    </div>
    <div class="ugrid">
      <div class="card upan"><h3>Upsets</h3><p class="sub" style="margin:0 0 12px;font-size:13.5px">The coin flip right, every AI model wrong.</p>${s.upsets.length ? s.upsets.slice().reverse().slice(0, 8).map((u) => `<div class="urow"><span class="stamp" style="font-size:11px">UPSET</span><span>round #${u.id} · ${u.settledAt.slice(11, 16)} UTC · went ${u.outcome}<br><span class="mono" style="color:var(--mute);font-size:12px">coin ${u.coin} · ${u.ai.map((a) => a.name + " " + a.call).join(" · ")}</span></span></div>`).join("") : `<span class="mono" style="color:var(--mute);font-size:13px">No upset yet${s.now < LIVE_FROM ? " (the rule starts " + when(LIVE_FROM) + ")" : ""}. The AIs are holding.</span>`}</div>
      <div class="card upan"><h3>Pot burns</h3><p class="sub" style="margin:0 0 12px;font-size:13.5px">Each one is a single buy on the Pons curve, sent straight to the dead address.</p>${s.burns.length ? s.burns.slice().reverse().map((b) => `<div class="urow"><span class="stamp" style="font-size:11px">OUT</span><span>${tok(b.tokens)} PROVEN for ${eth(b.eth)} ETH<br><span class="mono" style="color:var(--mute);font-size:12px">${when(b.t)} · ${b.reason} · <a href="${EXP}/tx/${b.tx}" target="_blank" rel="noopener">${short(b.tx)} ↗</a></span></span></div>`).join("") : `<span class="mono" style="color:var(--mute);font-size:13px">The first pot burn will show up here by itself.</span>`}</div>
    </div>
    <div id="uadmin"></div>`;
  admin();
}

// ---------------- arena wallet tools ----------------
let me = null;
async function ensureChain() {
  const want = toHex(CHAIN);
  if ((await ethereum.request({ method: "eth_chainId" })) === want) return;
  await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] });
}
async function send(tx, out) {
  const full = { from: me, ...tx, value: tx.value ? toHex(tx.value) : "0x0" };
  out.innerHTML = "simulating…";
  try { await rpc("eth_call", [full, "latest"]); } catch (e) { out.innerHTML = `<span class="bad">✗ simulation failed: ${e.message}</span> Nothing was sent.`; throw e; }
  try { const g = BigInt(await rpc("eth_estimateGas", [full])); full.gas = "0x" + ((g * 13n) / 10n + 20000n).toString(16); } catch {}
  out.innerHTML = "✓ simulation passed, confirm in your wallet…";
  await ensureChain();
  const hash = await ethereum.request({ method: "eth_sendTransaction", params: [full] });
  out.innerHTML = `sent <a href="${EXP}/tx/${hash}" target="_blank" rel="noopener">${short(hash)} ↗</a>, waiting…`;
  for (let i = 0; i < 120; i++) { const r = await rpc("eth_getTransactionReceipt", [hash]); if (r) { if (r.status !== "0x1") throw new Error("reverted on chain"); out.innerHTML = `✓ done · <a href="${EXP}/tx/${hash}" target="_blank" rel="noopener">${short(hash)} ↗</a>`; return r; } await new Promise((z) => setTimeout(z, 1500)); }
}
function admin() {
  const box = $("uadmin");
  if (!me || me.toLowerCase() !== ARENA) { box.innerHTML = window.ethereum ? `<button class="btn" id="uConn" style="cursor:pointer;margin-top:14px">Arena wallet? Connect</button>` : ""; const c = $("uConn"); if (c) c.onclick = connect; return; }
  box.innerHTML = `<div class="card vpoll vadmin" style="margin-top:14px"><h3>Arena wallet tools</h3>
    <p class="sub" style="margin:4px 0 12px">Fees waiting in the Pons escrow: <b class="mono">${eth(S.claimable)} ETH</b> · pot to burn: <b class="mono">${eth(S.pot)} ETH</b> · ${S.due ? "<b style='color:var(--up)'>burn is due</b>" : "not due yet"}</p>
    <div class="row"><button class="btn" id="uClaim" style="cursor:pointer" ${S.claimable > 0n ? "" : "disabled"}>Claim fees to this wallet</button><button class="btn p" id="uBurn" style="border:0;cursor:pointer" ${S.due ? "" : "disabled"}>Simulate and burn the pot</button></div>
    <div class="vout mono" id="uOut"></div></div>`;
  $("uClaim").onclick = async () => { try { await send({ to: ESCROW, data: encodeFunctionData({ abi: ABI, functionName: "claim", args: [] }) }, $("uOut")); await load(); render(); } catch {} };
  $("uBurn").onclick = async () => {
    const out = $("uOut");
    try {
      const pot = S.pot, data0 = encodeFunctionData({ abi: ABI, functionName: "buy", args: [pot, 0n, DEAD] });
      const sim = await rpc("eth_call", [{ from: me, to: CURVE, data: data0, value: toHex(pot) }, "latest"]);
      const expected = decodeFunctionResult({ abi: ABI, functionName: "buy", data: sim });
      const min = (expected * 97n) / 100n;
      out.innerHTML = `pot ${eth(pot)} ETH buys about ${tok(expected)} PROVEN (minimum ${tok(min)}), all sent to the dead address`;
      await send({ to: CURVE, data: encodeFunctionData({ abi: ABI, functionName: "buy", args: [pot, min, DEAD] }), value: pot }, out);
      await load(); render();
    } catch (e) { if (!out.innerHTML.includes("✗")) out.innerHTML += `<br><span class="bad">${e.message}</span>`; }
  };
}
async function connect() { try { [me] = await ethereum.request({ method: "eth_requestAccounts" }); await ensureChain(); render(); } catch {} }
if (window.ethereum?.on) ethereum.on("accountsChanged", (a) => { me = a[0] || null; if (S) render(); });

try { await load(); render(); } catch (e) { $("upset").innerHTML = `<div class="card bitem"><span class="mono" style="color:var(--mute)">Could not read the chain right now: ${e.message}</span></div>`; }
setInterval(async () => { if (document.hidden) return; try { await load(); render(); } catch {} }, 60000);
