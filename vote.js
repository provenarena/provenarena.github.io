// Holder vote: read polls and votes from the ProvenBallot contract, weight each voter by current PROVEN balance,
// and let a holder vote from their own wallet (simulate first, then sign). Admin tools appear only for the arena wallet.
import { encodeFunctionData, encodeDeployData, decodeEventLog, decodeErrorResult, getContractAddress, toHex } from "/viem.min.js";

const BALLOT = "0x02be5762f61ba651ecfffd81d3b9509f02b8b7dc"; // ProvenBallot, deployed by the arena wallet
const BALLOT_BLOCK = 125574046;  // block of that deployment
const RPC = "https://rpc.mainnet.chain.robinhood.com", CHAIN = 4663, EXP = "https://robinhoodchain.blockscout.com";
const TOKEN = "0x9d0bc8f9a8952aeb8d5f275dbf1e475c5e56b2cd", ARENA = "0xfd66dbb5e56f323041788a699f7f5bc89406447a";
const B = await (await fetch("/ballot.json")).json();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
const fmt = (x) => Math.round(x).toLocaleString("en-US");

async function rpc(method, params) {
  for (let k = 0; k < 6; k++) {
    const j = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
    if (j.error?.code === 429) { await new Promise((r) => setTimeout(r, 1500 * (k + 1))); continue; }
    if (j.error) { const e = new Error(j.error.message); e.data = j.error.data; throw e; }
    return j.result;
  }
  throw new Error("RPC busy, try again in a minute");
}
const balanceOf = async (a) => Number(BigInt(await rpc("eth_call", [{ to: TOKEN, data: "0x70a08231" + a.slice(2).toLowerCase().padStart(64, "0") }, "latest"])) / 10n ** 14n) / 1e4;
const why = (e) => { const d = e?.data?.data || e?.data; if (typeof d === "string" && d.length >= 10) { try { return decodeErrorResult({ abi: B.abi, data: d }).errorName; } catch {} } return e?.shortMessage || e?.message || String(e); };
const NICE = { NoTokens: "This wallet holds no PROVEN.", Closed: "This poll is closed.", BadOption: "That option does not exist.", NotArena: "Only the arena wallet can open polls.", BadPoll: "Poll settings are not valid." };

async function logs(topic0, extra = []) {
  const head = parseInt(await rpc("eth_blockNumber", []), 16), out = [];
  for (let a = BALLOT_BLOCK; a <= head; a += 29000) out.push(...(await rpc("eth_getLogs", [{ address: BALLOT, topics: [topic0, ...extra], fromBlock: "0x" + a.toString(16), toBlock: "0x" + Math.min(head, a + 28999).toString(16) }])));
  return out;
}

// ---------------- wallet ----------------
let me = null;
async function ensureChain() {
  const want = toHex(CHAIN);
  if ((await ethereum.request({ method: "eth_chainId" })) === want) return;
  try { await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] }); }
  catch (e) { if (e.code !== 4902) throw e; await ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: want, chainName: "Robinhood Chain", rpcUrls: [RPC], nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, blockExplorerUrls: [EXP] }] }); }
}
$("vConnect").onclick = async () => {
  if (!window.ethereum) { $("vMe").textContent = "no wallet in this browser"; return; }
  try { [me] = await ethereum.request({ method: "eth_requestAccounts" }); await ensureChain(); await showMe(); render(); } catch (e) { $("vMe").textContent = why(e); }
};
if (window.ethereum?.on) ethereum.on("accountsChanged", (a) => { me = a[0] || null; showMe(); render(); });
let myBal = 0;
async function showMe() {
  if (!me) { $("vMe").textContent = "not connected"; $("vBal").textContent = ""; return; }
  myBal = await balanceOf(me);
  $("vMe").textContent = short(me);
  $("vBal").textContent = myBal > 0 ? `${fmt(myBal)} PROVEN · can vote` : "no PROVEN in this wallet";
  $("vConnect").textContent = "Connected";
}
async function send(tx, out) {
  const full = { from: me, ...tx, value: "0x0" };
  out.innerHTML = "simulating…";
  try { await rpc("eth_call", [full, "latest"]); } catch (e) { out.innerHTML = `<span class="bad">✗ ${esc(NICE[why(e)] || why(e))}</span> Nothing was sent.`; throw e; }
  // give the wallet a gas limit so it does not need to estimate on its own (some wallets fail at that)
  try { const g = BigInt(await rpc("eth_estimateGas", [full])); full.gas = "0x" + ((g * 13n) / 10n + 20000n).toString(16); } catch {}
  out.innerHTML = "✓ simulation passed, confirm in your wallet…";
  await ensureChain();
  const hash = await ethereum.request({ method: "eth_sendTransaction", params: [full] });
  out.innerHTML = `sent <a href="${EXP}/tx/${hash}" target="_blank" rel="noopener">${short(hash)} ↗</a>, waiting…`;
  for (let i = 0; i < 120; i++) { const r = await rpc("eth_getTransactionReceipt", [hash]); if (r) { if (r.status !== "0x1") throw new Error("reverted on chain"); out.innerHTML = `✓ done · <a href="${EXP}/tx/${hash}" target="_blank" rel="noopener">${short(hash)} ↗</a>`; return r; } await new Promise((z) => setTimeout(z, 1500)); }
  throw new Error("no receipt yet, check the explorer");
}

// ---------------- polls ----------------
let POLLS = [];
async function load() {
  if (!BALLOT) { POLLS = []; return; }
  const opened = (await logs(null)).map((l) => { try { return { l, e: decodeEventLog({ abi: B.abi, data: l.data, topics: l.topics }) }; } catch { return null; } }).filter(Boolean);
  const polls = new Map();
  for (const { l, e } of opened) {
    if (e.eventName === "PollOpened") polls.set(Number(e.args.pollId), { id: Number(e.args.pollId), q: e.args.question, opts: e.args.options, opensAt: Number(e.args.opensAt), closesAt: Number(e.args.closesAt), votes: new Map() });
  }
  for (const { l, e } of opened) if (e.eventName === "Voted") { const p = polls.get(Number(e.args.pollId)); if (p) p.votes.set(e.args.voter.toLowerCase(), { option: Number(e.args.option), block: parseInt(l.blockNumber, 16) }); }
  POLLS = [...polls.values()].sort((a, b) => b.id - a.id);
  for (const p of POLLS) {
    p.tally = p.opts.map(() => 0); p.voters = p.opts.map(() => 0);
    const frozen = await fetch(`/data/polls/${p.id}.json`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (frozen) { p.tally = frozen.tally; p.voters = frozen.voters; p.frozen = frozen; continue; }
    for (const [voter, v] of p.votes) { const w = await balanceOf(voter); p.tally[v.option] += w; if (w > 0) p.voters[v.option]++; }
  }
}
function render() {
  const box = $("vPolls");
  if (!BALLOT) { box.innerHTML = `<div class="card vpoll"><h3>First poll opens soon</h3><p class="sub" style="margin:6px 0 0">The ballot contract is tested and waiting to be deployed by the arena wallet. The first question: which model joins the arena next.</p>${adminHTML()}</div>`; wireAdmin(); return; }
  const now = Date.now() / 1000;
  box.innerHTML = (POLLS.length ? POLLS.map((p) => {
    const open = now < p.closesAt, total = p.tally.reduce((a, b) => a + b, 0), mine = me ? p.votes.get(me.toLowerCase()) : null, lead = Math.max(...p.tally);
    return `<div class="card vpoll"><div class="vhead"><span class="vtag ${open ? "on" : ""}">${open ? "● open" : p.frozen ? "final" : "closed · counting"}</span><span class="mono">poll #${p.id} · ${open ? "closes" : "closed"} ${new Date(p.closesAt * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</span></div>
      <h3>${esc(p.q)}</h3>
      <div class="vopts">${p.opts.map((o, i) => { const pct = total ? (p.tally[i] / total) * 100 : 0; return `<button class="vopt ${mine && mine.option === i ? "mine" : ""} ${!open && total && p.tally[i] === lead ? "win" : ""}" data-p="${p.id}" data-o="${i}" ${open ? "" : "disabled"}><span class="vbar" style="width:${pct}%"></span><span class="vname">${esc(o)}${mine && mine.option === i ? " · your vote" : ""}</span><span class="vnum mono">${pct.toFixed(1)}% · ${p.voters[i]} wallet${p.voters[i] === 1 ? "" : "s"}</span></button>`; }).join("")}</div>
      <div class="vmeta mono">${fmt(total)} PROVEN voted · ${p.votes.size} wallet${p.votes.size === 1 ? "" : "s"} · ${p.frozen ? `counted at block ${p.frozen.block.toLocaleString("en-US")}` : "weights use each wallet's balance right now; the final count is frozen once the poll closes"}</div>
      <div class="vout mono" id="vout-${p.id}"></div></div>`;
  }).join("") : `<div class="card vpoll"><h3>No poll is open yet</h3><p class="sub" style="margin:6px 0 0">The ballot is live. The first poll appears here as soon as the arena wallet opens it.</p></div>`) + adminHTML();
  box.querySelectorAll(".vopt").forEach((b) => (b.onclick = async () => {
    const out = $("vout-" + b.dataset.p);
    if (!me) { out.textContent = "Connect your wallet first."; return; }
    try { await send({ to: BALLOT, data: encodeFunctionData({ abi: B.abi, functionName: "vote", args: [BigInt(b.dataset.p), Number(b.dataset.o)] }) }, out); await load(); render(); } catch {}
  }));
  wireAdmin();
}

// ---------------- arena wallet tools ----------------
const isArena = () => me && me.toLowerCase() === ARENA;
function adminHTML() {
  if (!isArena()) return "";
  return `<div class="card vpoll vadmin"><h3>Arena wallet tools</h3>${!BALLOT ? `<p class="sub" style="margin:6px 0 12px">Step 1: deploy the ballot contract from this wallet.</p><button class="btn p" id="aDeploy" style="border:0;cursor:pointer">Simulate and deploy ballot</button>` :
    `<p class="sub" style="margin:6px 0 12px">Open a poll. One option per line, 2 to 8 options.</p><input id="aQ" class="vin" value="Which model joins the arena next?"><textarea id="aO" class="vin" rows="4">Llama 3.3 70B\nDeepSeek V3\nQwen3\nMistral Small</textarea><label class="mono" style="color:var(--mute);font-size:12px">runs for (hours) <input id="aH" class="vin" value="24" style="width:80px;display:inline-block"></label><br><button class="btn p" id="aOpen" style="border:0;cursor:pointer;margin-top:10px">Simulate and open poll</button>`}<div class="vout mono" id="aOut"></div></div>`;
}
function wireAdmin() {
  const d = $("aDeploy"), o = $("aOpen"), out = $("aOut");
  if (d) d.onclick = async () => {
    try {
      const nonce = parseInt(await rpc("eth_getTransactionCount", [me, "latest"]), 16), addr = getContractAddress({ from: me, nonce: BigInt(nonce) });
      const r = await send({ data: encodeDeployData({ abi: B.abi, bytecode: B.bytecode, args: [TOKEN] }) }, out);
      out.innerHTML += `<br>✓ ballot deployed at <b>${r.contractAddress || addr}</b> in block ${parseInt(r.blockNumber, 16)}. Send this address and block to the site maintainer.`;
    } catch (e) { out.innerHTML += `<br><span class="bad">${esc(why(e))}</span>`; }
  };
  if (o) o.onclick = async () => {
    const opts = $("aO").value.split("\n").map((s) => s.trim()).filter(Boolean), hrs = Number($("aH").value);
    try { await send({ to: BALLOT, data: encodeFunctionData({ abi: B.abi, functionName: "open", args: [$("aQ").value.trim(), opts, BigInt(Math.floor(Date.now() / 1000 + hrs * 3600))] }) }, out); await load(); render(); }
    catch (e) { out.innerHTML += `<br><span class="bad">${esc(NICE[why(e)] || why(e))}</span>`; }
  };
}

if (BALLOT) $("vAddr").innerHTML = `<a href="${EXP}/address/${BALLOT}" target="_blank" rel="noopener">${BALLOT}</a>`;
try { await load(); } catch (e) { $("vPolls").innerHTML = `<div class="card vpoll"><span class="mono" style="color:var(--mute)">Could not read the chain right now: ${esc(why(e))}</span></div>`; }
render();
setInterval(async () => { if (document.hidden || !BALLOT) return; try { await load(); render(); } catch {} }, 30000);
