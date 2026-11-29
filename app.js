
(async () => {
  const RPC = "https://rpc.mainnet.chain.robinhood.com";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (id) => document.getElementById(id);
  const setT = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  const fmt = (n) => n.toLocaleString("en-US");
  async function rpc(method, params) {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
  }

  // ---------- light threads, pulsing with real blocks ----------
  const cv = $("threads"), ctx = cv.getContext("2d");
  let W = 0, H = 0, DPR = Math.min(devicePixelRatio || 1, 1.5), visible = true, t = 0;
  const N = innerWidth < 640 ? 9 : 15;
  const threads = Array.from({ length: N }, (_, i) => ({ y: 0.18 + (i / N) * 0.7, amp: 30 + Math.random() * 70, f: 0.6 + Math.random() * 1.2, ph: Math.random() * 6.28, sp: 0.15 + Math.random() * 0.35, hue: Math.random() }));
  const pulses = [];
  function resize() { W = cv.clientWidth; H = cv.clientHeight; cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); }
  addEventListener("resize", resize); resize();
  let mx = -9999, my = 0, mxs = -9999, mys = 0;
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") { const r = cv.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; } }, { passive: true });
  const base = (th, x) => H * th.y + Math.sin((x / W) * th.f * 6.28 + th.ph + t * th.sp) * th.amp + Math.sin((x / W) * 13 + t * 0.7 + th.ph) * 8;
  const yAt = (th, x) => { const y = base(th, x); if (mxs < -999) return y; const dx = x - mxs, g = Math.exp(-(dx * dx) / 26000); return y + (mys - y) * 0.35 * g * Math.exp(-Math.abs(mys - y) / 260); };
  function frame() {
    if (!visible) return;
    t += reduce ? 0 : 0.016; if (mx > -999) { mxs = mxs < -999 ? mx : mxs + (mx - mxs) * 0.08; mys += (my - mys) * 0.08; }
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    const step = W / 70;
    for (const th of threads) {
      const g = ctx.createLinearGradient(0, 0, W, 0);
      const a = th.hue < 0.5 ? "255,126,182" : "240,168,48";
      g.addColorStop(0, `rgba(${a},0)`); g.addColorStop(0.5, `rgba(${a},.32)`); g.addColorStop(1, `rgba(${a},0)`);
      ctx.strokeStyle = g; ctx.lineWidth = 1.2; ctx.beginPath();
      for (let x = 0; x <= W + step; x += step) { const y = yAt(th, x); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i]; p.x += p.v; if (p.x > W + 60) { pulses.splice(i, 1); continue; }
      const th = threads[p.th], y = yAt(th, p.x), c = th.hue < 0.5 ? "255,126,182" : "255,190,90";
      const rg = ctx.createRadialGradient(p.x, y, 0, p.x, y, 26 * p.s); rg.addColorStop(0, `rgba(${c},.9)`); rg.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(p.x, y, 26 * p.s, 0, 6.28); ctx.fill();
      ctx.strokeStyle = `rgba(${c},.55)`; ctx.lineWidth = 2; ctx.beginPath();
      for (let k = 0; k < 10; k++) { const x = p.x - k * 9; const yy = yAt(th, x); k ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy); } ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
    requestAnimationFrame(frame);
  }
  new IntersectionObserver(([e]) => { const was = visible; visible = e.isIntersecting && !document.hidden; if (visible && !was) requestAnimationFrame(frame); }).observe(cv);
  document.addEventListener("visibilitychange", () => { const was = visible; visible = !document.hidden; if (visible && !was) requestAnimationFrame(frame); });
  requestAnimationFrame(frame);
  const firePulse = (txs) => { const n = Math.min(3, 1 + Math.floor(txs / 4)); for (let i = 0; i < n; i++) pulses.push({ th: Math.floor(Math.random() * N), x: -40 - i * 50, v: 3 + Math.random() * 3, s: 0.6 + Math.min(txs, 12) / 14 }); if (pulses.length > 40) pulses.splice(0, pulses.length - 40); };

  document.querySelectorAll("#h1 .w").forEach((w, i) => (w.style.animationDelay = 0.15 + i * 0.09 + "s"));
  // ---------- live block ticker (real data) ----------
  let lastBlock = 0; const blockClock = [];
  const secPerBlock = () => blockClock.length > 3 ? (blockClock.at(-1)[1] - blockClock[0][1]) / 1000 / Math.max(1, blockClock.at(-1)[0] - blockClock[0][0]) : 0.125;
  async function poll() {
    try {
      const hex = await rpc("eth_blockNumber", []), n = parseInt(hex, 16);
      if (n !== lastBlock) {
        const blk = await rpc("eth_getBlockByNumber", [hex, false]);
        const txs = Math.max(0, blk.transactions.length - 1); // minus the system tx at the start of every block
        lastBlock = n; setT("tkBlock", "#" + fmt(n)); setT("tkTx", txs);
        const tb = $("tkBlock"); if (tb) { tb.classList.remove("flash"); void tb.offsetWidth; tb.classList.add("flash"); }
        blockClock.push([n, Date.now()]); if (blockClock.length > 30) blockClock.shift();
        if (visible && innerWidth > 1180 && $("txs")) {
          const box = $("txs"); box.querySelectorAll(".new").forEach((x) => x.classList.remove("new"));
          for (const h of blk.transactions.slice(1, 4)) { const d = document.createElement("div"); d.className = "tx new"; d.innerHTML = `<b>#${fmt(n)}</b> ${h.slice(0, 18)}…${h.slice(-6)}`; box.prepend(d); }
          while (box.children.length > 16) box.lastChild.remove();
        }
        if (visible) firePulse(txs);
        document.dispatchEvent(new CustomEvent("block", { detail: { n, txs } }));
      }
    } catch { setT("tkBlock", "offline"); }
    setTimeout(poll, document.hidden ? 8000 : 1600);
  }
  poll();

  // ---------- round clock (real UTC) ----------
  let ROUND_ID = 0, ROUND_OPEN_UNTIL = 0;
  const pad = (x) => String(x).padStart(2, "0");
  function clock() {
    const now = new Date(), next = new Date(now); next.setUTCMinutes(0, 0, 0); next.setUTCHours(now.getUTCHours() + 1);
    const s = Math.max(0, Math.floor((next - now) / 1000));
    setT("cdown", ROUND_OPEN_UNTIL && now / 1000 > ROUND_OPEN_UNTIL ? "settling…" : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`); setT("exCd", `${pad(Math.floor(s / 60))}:${pad(s % 60)}`);
    setT("tkNext", `${pad(next.getUTCHours())}:00 · ${pad(Math.floor(s / 60))}:${pad(s % 60)}`);
    setT("rnum", "#" + (ROUND_ID || Math.floor(now.getTime() / 3600000)));
  }
  clock(); setInterval(clock, 1000);

  // ---------- real round data (written every hour by the arena engine) ----------
  const getData = async (f) => { try { const r = await fetch("/data/" + f, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; } };
  const canonical = (v) => Array.isArray(v) ? "[" + v.map(canonical).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}" : JSON.stringify(v);
  const needsData = $("models") || $("sealJson") || $("term") || $("lbrows");
  const LATEST = needsData ? await getData("latest.json") : null, ROUND = LATEST && LATEST.round;
  const BOARD = $("lbrows") ? await getData("leaderboard.json") : null;
  // ---------- models: real answers when a round exists, otherwise clearly marked preview ----------
  let MODELS = [
    { name: "Model A", via: "open-weight, large", up: true, c: 71, why: "Buy volume rose for three straight 10-minute windows while sell size shrank. Momentum, not a reversal." },
    { name: "Model B", via: "open-weight, fast", up: false, c: 58, why: "Two large sells near the end of the hour. Thin liquidity means the next hour starts under pressure." },
    { name: "Model C", via: "frontier, closed", up: true, c: 63, why: "Swap count is up 40% on the hour with steady trade sizes, which usually means new buyers rather than one whale." },
    { name: "Model D", via: "frontier, closed", up: true, c: 54, why: "Signals are mixed. Slight edge to up from the volume trend, low confidence." },
  ];
  if (ROUND) { ROUND_ID = ROUND.id; if (ROUND.status === "open") ROUND_OPEN_UNTIL = ROUND.settlesAt; }
  if (ROUND) MODELS = ROUND.answers.map((a) => ({ name: a.name, via: a.kind === "baseline" ? "baseline · no AI" : "AI · " + a.provider, up: a.call === "up", c: a.valid ? Math.round(a.confidence * 100) : 0, why: a.valid ? a.reason : "No valid answer this round (" + (a.error ? "error" : "broke the format") + "). Scored as a coin flip.", valid: a.valid }));
  if ($("models")) {
    if (ROUND) {
      const pv = document.querySelector(".round .preview"); if (pv) { pv.textContent = "Live · sealed " + ROUND.seal.hash.slice(0, 10) + "…"; pv.classList.add("livebadge"); }
      const q = document.querySelector(".round .asset"); if (q) q.innerHTML = `question: <b>${ROUND.question}</b><br>price at ${ROUND.opensAtIso.slice(11, 16)} UTC: <b>${ROUND.startPrice.toFixed(2)} USDG</b> · from ${ROUND.snapshot.swaps.toLocaleString("en-US")} swaps in the hour before` + (LATEST.previous ? `<br>last settled round #${LATEST.previous.id}: <b>${LATEST.previous.startPrice.toFixed(2)} → ${LATEST.previous.settlement.price.toFixed(2)} (${LATEST.previous.settlement.outcome})</b>` : "");
    }
  $("models").innerHTML = MODELS.map((m, i) => `<div class="m think" id="m${i}"><div class="pk"></div><div class="thinking"></div><div class="name">${m.name}</div><div class="via">${m.via}</div><div class="call"><span class="arrow ${m.valid === false ? "" : m.up ? "up" : "dn"}" style="opacity:0">${m.valid === false ? "–" : m.up ? "↑" : "↓"}</span><span class="conf" style="opacity:0">${m.valid === false ? "NO ANSWER" : (m.up ? "UP" : "DOWN") + " · " + m.c + "% sure"}</span></div><div class="bar"><i></i></div><p class="why">thinking…</p></div>`).join("");
  let revealed = false;
  function revealModels() {
    if (revealed) return; revealed = true;
    MODELS.forEach((m, i) => setTimeout(() => {
      const el = $("m" + i); el.classList.remove("think"); el.classList.add("hot");
      el.querySelector(".arrow").style.opacity = 1; el.querySelector(".conf").style.opacity = 1;
      el.querySelector(".bar i").style.width = m.c + "%"; el.querySelector(".why").textContent = m.why;
    }, reduce ? 0 : 700 + i * 650));
  }
  new IntersectionObserver(([e], o) => { if (e.isIntersecting) { revealModels(); o.disconnect(); } }, { threshold: 0.35 }).observe($("models"));

  }
  // preview leaderboard
  let LB = [["Model C", "61%", "0.231"], ["Model A", "58%", "0.238"], ["Model D", "55%", "0.244"], ["Model B", "49%", "0.262"]], LBREC = null;
  if (BOARD && BOARD.players && BOARD.players.length) {
    LB = BOARD.players.map((p) => [p.name + (p.kind === "baseline" ? ' <span class="kb">baseline</span>' : ""), Math.round(p.hitRate * 100) + "%", p.brier.toFixed(3), p.rounds]);
    LBREC = BOARD.players.map((p) => p.recent.map((x) => x.brier));
    const note = document.querySelector("#board .preview"); if (note) note.parentElement.innerHTML = `<span class="preview livebadge">Live</span>&nbsp; ${BOARD.settledRounds} settled round${BOARD.settledRounds === 1 ? "" : "s"} · updated ${BOARD.updatedAt.slice(0, 16).replace("T", " ")} UTC · the graph shows each round's Brier score, lower is better.`;
  }
  function sparkReal(vals) {
    if (!vals || vals.length < 2) return '<span class="mono" style="color:var(--mute);font-size:12px">' + (vals && vals.length ? "1 round" : "") + "</span>";
    const d = vals.map((v, k) => (k ? "L" : "M") + ((k * 100) / (vals.length - 1)).toFixed(1) + " " + (3 + Math.min(1, v) * 22).toFixed(1)).join("");
    return `<svg class="spark" viewBox="0 0 100 28" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="url(#sg)" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function spark(seed) {
    let v = 12, d = ""; const r = (k) => (Math.sin(seed * 9.1 + k * 3.7) + 1) / 2;
    for (let k = 0; k < 24; k++) { v = Math.max(3, Math.min(25, v + (r(k) - 0.47) * 8)); d += (k ? "L" : "M") + (k * 100 / 23).toFixed(1) + " " + v.toFixed(1); }
    return `<svg class="spark" viewBox="0 0 100 28" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="url(#sg)" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
  }
  if ($("lbrows")) {
  $("lbrows").innerHTML = `<svg width="0" height="0" style="position:absolute"><defs><linearGradient id="sg"><stop offset="0" stop-color="#ff7eb6"/><stop offset="1" stop-color="#f0a830"/></linearGradient></defs></svg>` +
    LB.map((r, i) => `<div class="lr"><span class="rank">${String(i + 1).padStart(2, "0")}</span><span class="nm">${r[0]}</span><span class="num">${r[1]}</span><span class="num">${r[2]}</span><span class="sp">${LBREC ? sparkReal(LBREC[i]) : spark(i + 1)}</span></div>`).join("");

  }
  // ---------- playground: real chain read ----------
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const SWAPS = { "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822": "Uniswap v2-style pool", "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67": "Uniswap v3-style pool", "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f": "Uniswap v4 PoolManager" };
  const meta = {};
  async function token(a) {
    if (meta[a]) return meta[a];
    const dec = async (sel) => { try { return await rpc("eth_call", [{ to: a, data: sel }, "latest"]); } catch { return "0x"; } };
    const [s, d] = await Promise.all([dec("0x95d89b41"), dec("0x313ce567")]);
    let sym = "token"; try { if (s.length >= 194) { const len = parseInt(s.slice(66, 130), 16); sym = decodeURIComponent(s.slice(130, 130 + len * 2).replace(/(..)/g, "%$1")); } } catch {}
    return (meta[a] = { sym: sym.slice(0, 16), dec: d.length > 2 ? Number(BigInt(d)) : 18 });
  }
  const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
  const amt = (v, d) => { const x = Number(v) / 10 ** d; return x.toLocaleString("en-US", { maximumFractionDigits: x < 1 ? 6 : 2 }); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  if ($("pgf")) {
  $("pgf").onsubmit = async (e) => {
    e.preventDefault(); const h = $("pgq").value.trim(), f = $("facts"); f.style.display = "block";
    if (!/^0x[0-9a-fA-F]{64}$/.test(h)) { f.innerHTML = "Paste a transaction hash: 0x and 64 hex characters."; return; }
    f.innerHTML = "reading from Robinhood Chain…";
    try {
      const [tx, rc] = await Promise.all([rpc("eth_getTransactionByHash", [h]), rpc("eth_getTransactionReceipt", [h])]);
      if (!tx || !rc) { f.innerHTML = "No transaction with this hash on Robinhood Chain mainnet."; return; }
      const blk = await rpc("eth_getBlockByNumber", [rc.blockNumber, false]);
      const moves = [];
      for (const l of rc.logs) if (l.topics[0] === TRANSFER && l.topics.length === 3 && l.data.length === 66) { const m = await token(l.address); moves.push(`${short("0x" + l.topics[1].slice(26))} → ${short("0x" + l.topics[2].slice(26))} · <b>${amt(BigInt(l.data), m.dec)} ${esc(m.sym)}</b>`); }
      const venues = [...new Set(rc.logs.map((l) => SWAPS[l.topics[0]]).filter(Boolean))];
      const fee = BigInt(rc.gasUsed) * BigInt(rc.effectiveGasPrice || tx.gasPrice || 0);
      const when = new Date(parseInt(blk.timestamp, 16) * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
      f.innerHTML = `<b>${rc.status === "0x1" ? "✓ succeeded" : "✗ failed"}</b> · block ${fmt(parseInt(rc.blockNumber, 16))} · ${when}<br>from <b>${short(tx.from)}</b> to <b>${tx.to ? short(tx.to) : "new contract " + short(rc.contractAddress)}</b>${BigInt(tx.value) > 0n ? ` · sent <b>${amt(BigInt(tx.value), 18)} ETH</b>` : ""} · fee ${amt(fee, 18)} ETH<br>${venues.length ? "swap through: <b>" + venues.join(", ") + "</b><br>" : ""}${moves.length ? "token moves:<br>" + moves.slice(0, 8).join("<br>") + (moves.length > 8 ? `<br>…and ${moves.length - 8} more` : "") : "no token transfers"}`;
      $("cols").querySelectorAll(".col").forEach((c, i) => (c.innerHTML = `<b>Model ${"ABC"[i]}</b>The facts above are what this model will receive. Its explanation appears here once models are connected.`));
    } catch (err) { f.innerHTML = "Could not read the chain right now: " + esc(err.message); }
  };


  }
  // ---------- live swap feed (real data) ----------
  const VENUE = { "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822": "v2-style", "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67": "v3-style", "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f": "v4" };
  const BUCKET = 16, NB = 36, EXP = "https://robinhoodchain.blockscout.com";
  let swapFrom = 0, swapLogs = [], feedOn = false, totalSwaps = 0;
  if ($("bars")) {
  for (let i = 0; i < NB; i++) $("bars").appendChild(document.createElement("i"));
  async function swapPoll() {
    if (!feedOn || document.hidden) return setTimeout(swapPoll, 4000);
    try {
      const head = parseInt(await rpc("eth_blockNumber", []), 16);
      const from = Math.max(swapFrom || head - BUCKET * NB, head - BUCKET * NB);
      const logs = await rpc("eth_getLogs", [{ fromBlock: "0x" + from.toString(16), toBlock: "0x" + head.toString(16), topics: [Object.keys(VENUE)] }]);
      swapFrom = head + 1;
      const fresh = logs.map((l) => ({ b: parseInt(l.blockNumber, 16), v: VENUE[l.topics[0]], tx: l.transactionHash, pool: l.address }));
      swapLogs = swapLogs.concat(fresh).filter((x) => x.b > head - BUCKET * NB);
      const counts = new Array(NB).fill(0);
      for (const x of swapLogs) { const k = NB - 1 - Math.floor((head - x.b) / BUCKET); if (k >= 0 && k < NB) counts[k]++; }
      const mxc = Math.max(4, ...counts);
      [...$("bars").children].forEach((el, i) => (el.style.height = (counts[i] / mxc) * 100 + "%"));
      totalSwaps = swapLogs.length;
      const secs = BUCKET * NB * secPerBlock();
      $("swapRate").textContent = `${fmt(Math.round((totalSwaps * 60) / Math.max(secs, 1)))} swaps / min`;
      $("axL").textContent = `−${Math.round(secs)} s`;
      const list = $("swaps");
      if (list.firstChild && !list.firstChild.dataset.tx) list.innerHTML = "";
      const seenTx = new Set([...list.children].map((c) => c.dataset.tx)); for (const x of fresh.filter((x, i, a) => a.findIndex((y) => y.tx === x.tx) === i).slice(-6)) { if (seenTx.has(x.tx)) continue; const d = document.createElement("div"); d.className = "sw"; d.dataset.tx = x.tx; d.innerHTML = `<span class="v">${x.v}</span><a href="${EXP}/tx/${x.tx}" target="_blank" rel="noopener">${x.tx.slice(0, 12)}…${x.tx.slice(-4)}</a><span class="b">#${fmt(x.b)}</span>`; list.prepend(d); }
      while (list.children.length > 8) list.lastChild.remove();
    } catch {}
    setTimeout(swapPoll, 4000);
  }
  new IntersectionObserver(([e]) => { feedOn = e.isIntersecting; }, { rootMargin: "200px" }).observe($("arena"));
  swapPoll();

  }
  // ---------- cursor glow on cards ----------
  let gq = null;
  document.addEventListener("pointermove", (e) => {
    if (gq) return; gq = requestAnimationFrame(() => { gq = null;
      const c = e.target.closest && e.target.closest(".card"); if (!c) return;
      const r = c.getBoundingClientRect(); c.style.setProperty("--mx", e.clientX - r.left + "px"); c.style.setProperty("--my", e.clientY - r.top + "px"); });
  }, { passive: true });

  // ---------- steps progress line ----------
  if ($("steps")) {
  const stepsEl = $("steps"), progI = $("progi");
  addEventListener("scroll", () => { const r = stepsEl.getBoundingClientRect(), vh = innerHeight; const f = Math.min(1, Math.max(0, (vh * 0.85 - r.top) / (r.height + vh * 0.35))); progI.style.width = f * 100 + "%"; }, { passive: true });

  }
  // ---------- the seal: real SHA-256 in the browser ----------
  const sealObj = ROUND ? ROUND.seal.sealed : { round: Math.floor(Date.now() / 3600000), question: "Will the price of the tracked pair be higher at the next full hour?", answers: MODELS.map((m) => ({ model: m.name, call: m.up ? "up" : "down", confidence: m.c / 100, reason: m.why })) };
  let sealText = JSON.stringify(sealObj, null, 2), original = sealText, sealCanon = (t) => (ROUND ? canonical(JSON.parse(t)) : t), sealHex = "", publishedHex = "";
  async function sha(txt) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
  async function reseal(msg) {
    $("sealJson").textContent = sealText;
    const target = await sha(sealCanon(sealText)), el = $("sealHash"), hex = "0123456789abcdef"; let k = 0;
    const run = () => { k++; el.textContent = [...target].map((c, i) => (i < k * 4 ? c : hex[(Math.random() * 16) | 0])).join(""); if (k * 4 < 64 && !reduce) requestAnimationFrame(run); else el.textContent = target; };
    run(); sealHex = target; $("sealMsg").textContent = msg || (ROUND && target === ROUND.seal.hash ? "✓ Matches the hash published for round #" + ROUND.id + ". Your browser just verified it." : "");
  }
  if ($("sealJson")) {
  if (window.crypto && crypto.subtle) { sha(sealCanon(original)).then((h) => { publishedHex = h; if (ROUND) $("sealMsg").textContent = h === ROUND.seal.hash ? "✓ Matches the hash published for round #" + ROUND.id + ". Your browser just verified it." : "✗ Does not match the published hash."; }); reseal(); } else $("sealHash").textContent = "SHA-256 needs a secure page (https).";
  $("tamper").onclick = () => { const i = ROUND ? sealText.indexOf("\"reason\": \"") + 12 : sealText.indexOf("Momentum"); sealText = original.slice(0, i) + (original[i] === "x" ? "y" : "x") + original.slice(i + 1); reseal("One letter changed. The hash no longer matches the published one."); };
  $("restore").onclick = () => { sealText = original; reseal(ROUND ? "Restored. Same data, same hash as published." : "Restored. Same bytes, same hash."); };

  }
  // ---------- round log terminal (preview, with real numbers where possible) ----------
  const term = $("term"); let termRun = false;
  async function typeLog() {
    if (termRun) return; termRun = true;
    if (!totalSwaps) { try { const head = parseInt(await rpc("eth_blockNumber", []), 16); const logs = await rpc("eth_getLogs", [{ fromBlock: "0x" + (head - BUCKET * NB).toString(16), toBlock: "0x" + head.toString(16), topics: [Object.keys(VENUE)] }]); totalSwaps = logs.length; } catch {} }
    const hh = new Date(); const T = (m) => `${String(hh.getUTCHours()).padStart(2, "0")}:00:${String(m).padStart(2, "0")}`;
    const lines = ROUND ? [
      `<span class="c">[${ROUND.opensAtIso.slice(11, 19)}]</span> snapshot  <span class="cy">${fmt(ROUND.snapshot.swaps)}</span> swaps · ${ROUND.snapshot.from.slice(11, 16)}–${ROUND.snapshot.to.slice(11, 16)} UTC · close ${ROUND.snapshot.close}`,
      `<span class="c">[${ROUND.opensAtIso.slice(11, 19)}]</span> prompt    sent to ${ROUND.answers.length} players · same bytes · sha256 ${ROUND.promptHash.slice(0, 12)}…`,
      ...ROUND.answers.map((a) => `<span class="c">[${ROUND.sealedAtIso.slice(11, 19)}]</span> answer    ${a.name.slice(0, 24).padEnd(24)} ${a.valid ? `<span class="${a.call === "up" ? "g" : "y"}">${a.call === "up" ? "UP  " : "DOWN"}</span> ${Math.round(a.confidence * 100)}%` : '<span class="y">INVALID</span>'}`),
      `<span class="c">[${ROUND.sealedAtIso.slice(11, 19)}]</span> seal      sha256 <span class="cy">${ROUND.seal.hash.slice(0, 24)}…</span> published`,
      ROUND.status === "settled" ? `<span class="c">[${ROUND.settlesAtIso.slice(11, 19)}]</span> settled   ${ROUND.startPrice.toFixed(2)} → ${ROUND.settlement.price.toFixed(2)} · <span class="g">${ROUND.settlement.outcome}</span>` : `<span class="c">[--:--:--]</span> waiting   settles at ${ROUND.settlesAtIso.slice(11, 16)} UTC <span class="caret"></span>`,
    ] : [
      `<span class="c">[${T(0)}]</span> snapshot  <span class="cy">${fmt(totalSwaps || 0)}</span> swaps read from Robinhood Chain <span class="c">(live count, last ${Math.round(BUCKET * NB * secPerBlock())} s)</span>`,
      `<span class="c">[${T(1)}]</span> prompt    sent to 4 models · same bytes · json answers only`,
      ...MODELS.map((m, i) => `<span class="c">[${T(3 + i * 2)}]</span> answer    ${m.name.padEnd(8)} <span class="${m.up ? "g" : "y"}">${m.up ? "UP  " : "DOWN"}</span> ${m.c}%`),
      `<span class="c">[${T(12)}]</span> seal      sha256 <span class="cy">${(publishedHex || sealHex).slice(0, 24)}…</span> published`,
      `<span class="c">[${T(13)}]</span> waiting   settles at the next full hour <span class="caret"></span>`,
    ];
    term.innerHTML = "";
    for (const l of lines) { const d = document.createElement("div"); d.innerHTML = l; d.style.opacity = 0; term.appendChild(d); await new Promise((r) => setTimeout(r, reduce ? 0 : 420)); d.style.transition = "opacity .3s"; d.style.opacity = 1; }
  }
  if (term) new IntersectionObserver(([e], o) => { if (e.isIntersecting) { setTimeout(typeLog, 600); o.disconnect(); } }, { threshold: 0.4 }).observe(term);

  // ---------- count-up numbers on the leaderboard ----------
  if ($("lbrows")) {
  new IntersectionObserver(([e], o) => { if (!e.isIntersecting) return; o.disconnect();
    document.querySelectorAll("#lbrows .num").forEach((el) => { const txt = el.textContent, end = parseFloat(txt), pct = txt.endsWith("%"), dec = pct ? 0 : 3, t0 = performance.now();
      const f = (now) => { const k = Math.min(1, (now - t0) / 1200), v = end * (1 - Math.pow(1 - k, 3)); el.textContent = v.toFixed(dec) + (pct ? "%" : ""); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  }, { threshold: 0.3 }).observe($("lbrows"));

  }

  // ---------- home: scroll-lit manifesto ----------
  const scrub = $("scrub");
  if (scrub) {
    const HL = new Set(["public", "arena,", "chain", "score.", "sealed", "graded"]);
    scrub.innerHTML = scrub.textContent.split(/\s+/).map((w) => `<span class="sw2${HL.has(w.toLowerCase()) ? " hl" : ""}">${w}</span>`).join(" ");
    const ws = [...scrub.children];
    const lit = () => { const r = scrub.getBoundingClientRect(), vh = innerHeight; const f = Math.min(1, Math.max(0, (vh * 0.9 - r.top) / (r.height + vh * 0.15))); const n = Math.round(f * ws.length); ws.forEach((w, i) => w.classList.toggle("lit", i < n)); };
    addEventListener("scroll", lit, { passive: true }); lit();
  }
  // ---------- home: live stats ----------
  if ($("stBlocks")) {
    let first = 0;
    setInterval(() => { if (!lastBlock) return; if (!first) first = lastBlock; setT("stBlocks", fmt(lastBlock - first)); }, 500);
    const swapMin = async () => { if (document.hidden) return; try { const head = parseInt(await rpc("eth_blockNumber", []), 16); const span = Math.round(60 / secPerBlock()); const logs = await rpc("eth_getLogs", [{ fromBlock: "0x" + (head - Math.min(span, 900)).toString(16), toBlock: "0x" + head.toString(16), topics: [Object.keys(VENUE)] }]); const v = Math.round(logs.length * (span / Math.min(span, 900))); countTo($("stSwaps"), v); } catch {} };
    setTimeout(swapMin, 2500); setInterval(swapMin, 15000);
    document.querySelectorAll("[data-count]").forEach((el) => new IntersectionObserver(([e], o) => { if (e.isIntersecting) { countTo(el, +el.dataset.count, el.dataset.suffix || ""); o.disconnect(); } }, { threshold: 0.5 }).observe(el));
  }
  function countTo(el, end, suf = "") { if (!el) return; const startV = parseInt((el.textContent || "0").replace(/\D/g, "")) || 0, t0 = performance.now(); const f = (now) => { const k = Math.min(1, (now - t0) / 1100), v = Math.round(startV + (end - startV) * (1 - Math.pow(1 - k, 3))); el.textContent = fmt(v) + suf; if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }
  // ---------- home: final countdown + orb ----------
  if ($("finCd")) {
    setInterval(() => { const now = new Date(), s = 3599 - (now.getUTCMinutes() * 60 + now.getUTCSeconds()); setT("finCd", `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`); }, 1000);
    const oc = $("orb"), ox = oc.getContext("2d"); let ov = false, ot = 0;
    const osz = () => { oc.width = oc.clientWidth; oc.height = oc.clientHeight; }; osz(); addEventListener("resize", osz);
    const ring = Array.from({ length: 70 }, (_, i) => ({ a: (i / 70) * 6.28, r: 0.55 + Math.random() * 0.5, s: 0.002 + Math.random() * 0.004, z: Math.random() }));
    const odraw = () => { if (!ov) return; ot += reduce ? 0 : 1; const w = oc.clientWidth, h = oc.clientHeight, cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.55;
      ox.clearRect(0, 0, w, h);
      ox.globalCompositeOperation = "lighter";
      for (const p of ring) { p.a += p.s; const x = cx + Math.cos(p.a) * R * p.r * 1.25, y = cy + Math.sin(p.a) * R * p.r * 0.45; const sz = 1.5 + p.z * 2.5; ox.fillStyle = p.z > 0.5 ? "rgba(255,126,182,.85)" : "rgba(255,190,90,.85)"; ox.fillRect(x - sz / 2, y - sz / 2, sz, sz); }
      ox.globalCompositeOperation = "source-over"; requestAnimationFrame(odraw); };
    new IntersectionObserver(([e]) => { const was = ov; ov = e.isIntersecting && !document.hidden; if (ov && !was) requestAnimationFrame(odraw); }).observe(oc);
  }

  // ---------- home hero object: ?hero=crystal (default) or ?hero=chart ----------
  if ($("heroObj")) {
    const MODE = new URLSearchParams(location.search).get("hero") === "chart" ? "chart" : "crystal";
    const oc = $("heroObj"), ox = oc.getContext("2d"), obox = oc.parentElement, lbl = $("hlbl");
    let OW = 0, OH = 0, on = true, flash = 0, blink = 0, lastMin = new Date().getUTCMinutes();
    const osz = () => { OW = obox.clientWidth; OH = obox.clientHeight; oc.width = OW * DPR; oc.height = OH * DPR; ox.setTransform(DPR, 0, 0, DPR, 0, 0); };
    new ResizeObserver(osz).observe(obox); osz();
    const C = (k, a) => `rgba(${Math.round(255 - 15 * k)},${Math.round(126 + 42 * k)},${Math.round(182 - 134 * k)},${a})`;
    document.addEventListener("block", () => { blink = 1; });
    if (new URLSearchParams(location.search).has("seal")) setTimeout(() => (flash = 1), 2500);
    const loop = (fn) => { const f = (now) => { if (!on) return; const m = new Date().getUTCMinutes(); if (lastMin === 59 && m === 0) flash = 1; lastMin = m; fn(now); requestAnimationFrame(f); }; requestAnimationFrame(f); new IntersectionObserver(([e]) => { const was = on; on = e.isIntersecting && !document.hidden; if (on && !was) requestAnimationFrame(f); }).observe(oc); };

    if (MODE === "crystal") {
      lbl.innerHTML = `<small>sealed every hour</small><b id="hcd">--:--</b>`;
      const orbs = Array.from({ length: 6 }, (_, i) => ({ p: [Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5].map((v) => v * 0.9), v: [0, 0, 0].map(() => (Math.random() - 0.5) * 0.006), k: i / 5 }));
      const top = [], bot = [];
      for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + Math.PI / 6; top.push([Math.cos(a), -0.62, Math.sin(a)]); bot.push([Math.cos(a), 0.62, Math.sin(a)]); }
      loop((now) => {
        const t = now / 1000, ry = t * 0.35, rxa = 0.42 + Math.sin(t * 0.3) * 0.08, cx = OW / 2, cy = OH * 0.46, S = Math.min(OW, OH) * 0.3;
        const rot = ([x, y, z]) => { const x1 = x * Math.cos(ry) - z * Math.sin(ry), z1 = x * Math.sin(ry) + z * Math.cos(ry); const y2 = y * Math.cos(rxa) - z1 * Math.sin(rxa), z2 = y * Math.sin(rxa) + z1 * Math.cos(rxa); return [x1, y2, z2]; };
        const pr = (p) => { const [x, y, z] = rot(p), d = 3.2 / (3.2 + z); return [cx + x * S * d, cy + y * S * d, z]; };
        ox.clearRect(0, 0, OW, OH);
        const g = ox.createRadialGradient(cx, cy, 0, cx, cy, S * 1.9); g.addColorStop(0, `rgba(240,168,48,${0.18 + flash * 0.3})`); g.addColorStop(1, "rgba(12,7,5,0)"); ox.fillStyle = g; ox.fillRect(0, 0, OW, OH);
        // floor reflection
        const fg = ox.createRadialGradient(cx, cy + S * 1.35, 0, cx, cy + S * 1.35, S * 1.1); fg.addColorStop(0, "rgba(255,126,182,.12)"); fg.addColorStop(1, "rgba(255,126,182,0)"); ox.fillStyle = fg; ox.beginPath(); ox.ellipse(cx, cy + S * 1.35, S * 1.1, S * 0.18, 0, 0, 6.283); ox.fill();
        // orbs (players) inside
        const conv = flash > 0 ? flash : 0;
        ox.globalCompositeOperation = "lighter";
        for (const o of orbs) {
          for (let i = 0; i < 3; i++) { o.p[i] += o.v[i] * (reduce ? 0 : 1); const lim = i === 1 ? 0.5 : 0.62; if (Math.abs(o.p[i]) > lim) { o.v[i] *= -1; o.p[i] = Math.sign(o.p[i]) * lim; } }
          const q = o.p.map((v) => v * (1 - conv * 0.95)), [x, y, z] = pr(q), r = (5 + (1 - z) * 2.5) * (1 + conv);
          const rg = ox.createRadialGradient(x, y, 0, x, y, r * 4); rg.addColorStop(0, C(o.k, 0.95)); rg.addColorStop(1, C(o.k, 0)); ox.fillStyle = rg; ox.beginPath(); ox.arc(x, y, r * 4, 0, 6.283); ox.fill();
        }
        ox.globalCompositeOperation = "source-over";
        // wireframe edges, back ones faint
        const edges = []; for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; edges.push([top[i], top[j]], [bot[i], bot[j]], [top[i], bot[i]]); }
        for (const [a, b] of edges) {
          const A = pr(a), B = pr(b), z = (A[2] + B[2]) / 2, front = z < 0, k = (Math.atan2(a[2], a[0]) + 3.14) / 6.283;
          ox.strokeStyle = C(k, (front ? 0.85 : 0.22) + blink * 0.15 + flash * 0.15); ox.lineWidth = front ? 2.2 : 1.2;
          ox.beginPath(); ox.moveTo(A[0], A[1]); ox.lineTo(B[0], B[1]); ox.stroke();
          if (front) { ox.strokeStyle = C(k, 0.12 + blink * 0.1); ox.lineWidth = 8; ox.beginPath(); ox.moveTo(A[0], A[1]); ox.lineTo(B[0], B[1]); ox.stroke(); }
        }
        for (const v of [...top, ...bot]) { const P = pr(v); if (P[2] < 0.2) { ox.fillStyle = "#fff3ea"; ox.beginPath(); ox.arc(P[0], P[1], 2.2, 0, 6.283); ox.fill(); } }
        // seal: check mark appears when locked
        if (flash > 0) {
          ox.strokeStyle = `rgba(232,237,255,${Math.min(1, flash * 1.6)})`; ox.lineWidth = 5; ox.lineCap = "round"; ox.lineJoin = "round";
          ox.beginPath(); ox.moveTo(cx - S * 0.28, cy + S * 0.02); ox.lineTo(cx - S * 0.06, cy + S * 0.24); ox.lineTo(cx + S * 0.32, cy - S * 0.22); ox.stroke();
          flash = Math.max(0, flash - 0.004);
        }
        blink = Math.max(0, blink - 0.04);
        const d = new Date(), left = 3599 - (d.getUTCMinutes() * 60 + d.getUTCSeconds());
        setT("hcd", `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`);
      });
    } else {
      lbl.innerHTML = `<small>ETH / USDG · live from the chain</small><b id="hpx">…</b><span>next hour: <i>up or down?</i></span>`;
      const POOL = "0x52e65b17fb6e5ba00ed806f37afcd2daa50271ca", SW = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
      let pts = [], from = 0, drawn = 0;
      const price = (data) => { const s = Number(BigInt("0x" + data.slice(130, 194))) / 2 ** 96; return s * s * 1e12; };
      async function load() {
        try {
          const head = parseInt(await rpc("eth_blockNumber", []), 16), start = from || head - 28000;
          const logs = await rpc("eth_getLogs", [{ address: POOL, topics: [SW], fromBlock: "0x" + start.toString(16), toBlock: "0x" + head.toString(16) }]);
          from = head + 1;
          pts = pts.concat(logs.map((l) => ({ b: parseInt(l.blockNumber, 16), p: price(l.data) }))).filter((x) => x.b > head - 28800);
          if (pts.length) setT("hpx", pts.at(-1).p.toFixed(2));
        } catch {}
        setTimeout(load, 12000);
      }
      load();
      loop((now) => {
        ox.clearRect(0, 0, OW, OH);
        const hz = OH * 0.2, cx = OW * 0.5, t = now / 1000;
        // perspective floor grid
        for (let i = 1; i <= 14; i++) { const z = 1 + ((i + t * 0.6) % 14) * 0.35, y = hz + (OH * 0.62) / z; ox.strokeStyle = `rgba(255,170,120,${0.18 / z})`; ox.lineWidth = 1; ox.beginPath(); ox.moveTo(0, y); ox.lineTo(OW, y); ox.stroke(); }
        for (let i = -6; i <= 6; i++) { ox.strokeStyle = "rgba(255,170,120,.07)"; ox.beginPath(); ox.moveTo(cx + i * OW * 0.02, hz); ox.lineTo(cx + i * OW * 0.32, OH); ox.stroke(); }
        if (pts.length < 2) return;
        // bucket into 90 steps
        const N = 90, b0 = pts[0].b, b1 = pts.at(-1).b, arr = new Array(N).fill(null);
        for (const x of pts) { const k = Math.min(N - 1, Math.floor(((x.b - b0) / Math.max(1, b1 - b0)) * N)); arr[k] = x.p; }
        let last = pts[0].p; for (let i = 0; i < N; i++) { if (arr[i] == null) arr[i] = last; last = arr[i]; }
        const mn = Math.min(...arr), mx = Math.max(...arr), mid = (mn + mx) / 2, span = Math.max(mx - mn, mid * 0.0008);
        drawn = Math.min(N, drawn + (reduce ? N : 0.9));
        const P = arr.slice(0, Math.ceil(drawn)).map((v, i) => { const k = i / (N - 1), z = 1 + (1 - k) * 4.2, xw = ((v - mid) / span) * 0.9; return [cx + (xw * OW * 0.5) / z, hz + (OH * 0.62) / z - OH * 0.08 / z, z, k]; });
        ox.lineCap = "round"; ox.lineJoin = "round";
        for (let i = 1; i < P.length; i++) { const [x0, y0, z0] = P[i - 1], [x1, y1, , k] = P[i]; ox.strokeStyle = C(1 - k, 0.15 + 0.85 * k); ox.lineWidth = 1 + 3.2 * k; ox.beginPath(); ox.moveTo(x0, y0); ox.lineTo(x1, y1); ox.stroke(); }
        // glow under the near end
        const e = P.at(-1); if (!e) return;
        const pulse = 0.5 + 0.5 * Math.sin(t * 3);
        const rg = ox.createRadialGradient(e[0], e[1], 0, e[0], e[1], 40 + pulse * 14); rg.addColorStop(0, "rgba(255,126,182,.55)"); rg.addColorStop(1, "rgba(255,126,182,0)"); ox.fillStyle = rg; ox.beginPath(); ox.arc(e[0], e[1], 54, 0, 6.283); ox.fill();
        ox.fillStyle = "#fff"; ox.beginPath(); ox.arc(e[0], e[1], 5, 0, 6.283); ox.fill();
        // fork: up or down
        ox.setLineDash([4, 6]); ox.lineWidth = 2;
        ox.strokeStyle = `rgba(56,245,168,${0.4 + pulse * 0.5})`; ox.beginPath(); ox.moveTo(e[0], e[1]); ox.lineTo(e[0] + OW * 0.16, e[1] - OH * 0.12); ox.stroke();
        ox.strokeStyle = `rgba(255,92,138,${0.4 + (1 - pulse) * 0.5})`; ox.beginPath(); ox.moveTo(e[0], e[1]); ox.lineTo(e[0] + OW * 0.16, e[1] + OH * 0.1); ox.stroke();
        ox.setLineDash([]); ox.font = '600 22px "Space Grotesk", sans-serif'; ox.fillStyle = "rgba(56,245,168,.95)"; ox.fillText("↑", e[0] + OW * 0.17, e[1] - OH * 0.12 + 6); ox.fillStyle = "rgba(255,92,138,.95)"; ox.fillText("↓", e[0] + OW * 0.17, e[1] + OH * 0.1 + 8);
      });
    }
  }

  // ---------- burn page: PROVEN sent to the dead address, read live ----------
  if ($("bGrid")) {
    const TOK = "0x9d0bc8f9a8952aeb8d5f275dbf1e475c5e56b2cd", FROM = 125558416, SUPPLY = 1e9;
    const TR = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", DEADT = "0x000000000000000000000000000000000000000000000000000000000000dead";
    const G = $("bGrid"); for (let i = 0; i < 1000; i++) G.appendChild(document.createElement("i"));
    const shortA = (a) => a.slice(0, 6) + "…" + a.slice(-4);
    const ago = (t) => { const s = Math.floor(Date.now() / 1000 - t); return s < 3600 ? Math.floor(s / 60) + " min ago" : s < 86400 ? Math.floor(s / 3600) + " h ago" : Math.floor(s / 86400) + " d ago"; };
    (async () => {
      try {
        const head = parseInt(await rpc("eth_blockNumber", []), 16), logs = [];
        for (let a = FROM; a <= head; a += 29000) logs.push(...(await rpc("eth_getLogs", [{ address: TOK, topics: [TR, null, DEADT], fromBlock: "0x" + a.toString(16), toBlock: "0x" + Math.min(head, a + 28999).toString(16) }])));
        const burns = [];
        for (const l of logs) { const b = await rpc("eth_getBlockByNumber", [l.blockNumber, false]); burns.push({ amt: Number(BigInt(l.data) / 10n ** 14n) / 1e4, from: "0x" + l.topics[1].slice(26), tx: l.transactionHash, block: parseInt(l.blockNumber, 16), t: parseInt(b.timestamp, 16) }); }
        burns.sort((a, b) => b.block - a.block);
        const total = burns.reduce((s, b) => s + b.amt, 0), pct = (total / SUPPLY) * 100;
        { const el = $("bTotal"), end = Math.round(total), t0 = performance.now(); const f = (n) => { const k = Math.min(1, (n - t0) / 1400); el.textContent = Math.round(end * (1 - Math.pow(1 - k, 3))).toLocaleString("en-US"); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); } setT("bPct", pct.toFixed(2) + "%"); setT("bCount", String(burns.length));
        if (burns[0]) { setT("bLast", new Date(burns[0].t * 1000).toISOString().slice(11, 16)); setT("bLastAgo", new Date(burns[0].t * 1000).toISOString().slice(0, 10) + " UTC · " + ago(burns[0].t)); } else { setT("bLast", "—"); setT("bLastAgo", "none yet"); }
        const full = Math.floor(total / 1e6), cells = [...G.children];
        cells.forEach((c, i) => setTimeout(() => { if (i < full) c.className = "out"; else if (i === full && total % 1e6 > 0) c.className = "part"; }, reduce ? 0 : 400 + i * 12));
        setT("bGridNote", `${full.toLocaleString("en-US")} of 1,000 squares out`);
        $("bList").innerHTML = burns.length ? burns.map((b) => `<div class="card bitem in"><span class="stamp">OUT</span><div><div class="amt">${Math.round(b.amt).toLocaleString("en-US")}<small>PROVEN · ${((b.amt / SUPPLY) * 100).toFixed(3)}% of supply</small></div><div class="meta">${new Date(b.t * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC · block ${b.block.toLocaleString("en-US")} · from ${shortA(b.from)}</div></div><a href="https://robinhoodchain.blockscout.com/tx/${b.tx}" target="_blank" rel="noopener">${b.tx.slice(0, 10)}… ↗</a></div>`).join("")
          : `<div class="card bitem in"><span class="mono" style="color:var(--mute)">No burns yet. The first one will show up here by itself.</span></div>`;
      } catch (e) { $("bList").innerHTML = `<div class="card bitem in"><span class="mono" style="color:var(--mute)">Could not read the chain right now. Try again in a moment.</span></div>`; }
    })();
  }
  const nav = document.querySelector("nav"), bg = document.querySelector(".burger");
  if (bg) { bg.onclick = () => { nav.classList.toggle("open"); bg.setAttribute("aria-expanded", nav.classList.contains("open")); }; document.querySelectorAll(".mmenu a").forEach((a) => a.addEventListener("click", () => nav.classList.remove("open"))); }
  const caB = $("caBtn"); if (caB) caB.onclick = async () => { try { await navigator.clipboard.writeText(caB.dataset.ca); setT("caOk", "copied ✓"); } catch { prompt("Contract address", caB.dataset.ca); } setTimeout(() => setT("caOk", "copy"), 1800); };
  // reveal on scroll
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.12 });
  document.querySelectorAll(".rv").forEach((el) => io.observe(el));
})();
