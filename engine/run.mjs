// One tick of the arena. Safe to run any number of times per hour (it only does what is missing):
//   1. settle every open round whose hour has ended, and score each answer
//   2. open the round for the current hour: snapshot up to :00, ask every player, seal the answers
//   3. rebuild latest.json, leaderboard.json and index.json for the website
// Usage: node engine/run.mjs [dataDir]
import fs from "node:fs";
import path from "node:path";
import { canonical, sha256, hourId, iso } from "./lib.mjs";
import { snapshot, priceAt, PAIR } from "./snapshot.mjs";
import { players, ask, QUESTION, SYSTEM, userPrompt, AVAILABLE, probe } from "./models.mjs";

const DATA = path.resolve(process.argv[2] || "data");
const ROUNDS = path.join(DATA, "rounds");
const CONFIG = JSON.parse(fs.readFileSync(new URL("./config.json", import.meta.url)));
const OPEN_WINDOW = CONFIG.openWindowMinutes * 60; // a round is only opened this soon after :00
fs.mkdirSync(ROUNDS, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const write = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + "\n");
const roundFile = (id) => path.join(ROUNDS, `${id}.json`);

const now = process.env.ARENA_NOW ? Number(process.env.ARENA_NOW) : Math.floor(Date.now() / 1000); // ARENA_NOW only for tests on past hours
const thisHour = hourId(now) * 3600;

// ---------- 1. settle ----------
for (const f of fs.readdirSync(ROUNDS).filter((f) => f.endsWith(".json")).sort()) {
  const r = read(path.join(ROUNDS, f));
  if (r.status !== "open" || now < r.settlesAt) continue;
  const end = await priceAt(r.settlesAt);
  const up = end.price > r.startPrice ? 1 : 0; // strictly higher counts as up; equal counts as not higher
  for (const a of r.answers) {
    const p = a.valid ? (a.call === "up" ? a.confidence : 1 - a.confidence) : 0.5; // invalid answers score as a coin flip...
    a.score = { pUp: Math.round(p * 1000) / 1000, brier: Math.round((p - up) ** 2 * 10000) / 10000, hit: a.valid ? (a.call === "up") === !!up : false }; // ...but never as a hit
  }
  r.settlement = { price: end.price, block: end.block, tx: end.tx, outcome: up ? "up" : "down", changePct: Math.round(((end.price - r.startPrice) / r.startPrice) * 1e6) / 1e4 };
  r.status = "settled";
  write(path.join(ROUNDS, f), r);
  log(`settled round ${r.id}: ${r.startPrice.toFixed(2)} → ${end.price.toFixed(2)} (${r.settlement.outcome})`);
}

// ---------- 2. open this hour's round ----------
const id = hourId(thisHour);
if (!fs.existsSync(roundFile(id))) {
  if (now - thisHour > OPEN_WINDOW) {
    log(`round ${id} skipped: this run started ${Math.round((now - thisHour) / 60)} min after the hour (limit ${CONFIG.openWindowMinutes})`);
  } else {
    const snap = await snapshot(thisHour);
    if (!snap.swaps) {
      log(`round ${id} skipped: no swaps in the last hour`);
    } else {
      const start = await priceAt(thisHour);
      const snapHash = sha256(canonical(snap));
      const promptHash = sha256(SYSTEM + "\n\n" + userPrompt(snap));
      const ps = await players(CONFIG, log);
      const answers = await Promise.all(ps.map((p) => ask(p, snap)));
      write(path.join(DATA, "models-available.json"), { updatedAt: iso(now), note: "model names each provider offered this hour, plus a one-line test of each poll candidate; used to pick poll options that can really join", providers: AVAILABLE, candidates: await probe(CONFIG.pollCandidates || []) });
      for (const a of answers) log(`  ${a.name.padEnd(28)} ${a.valid ? `${a.call} ${a.confidence}` : "INVALID " + (a.error || "format")}`);
      const sealed = { id, question: QUESTION, opensAt: thisHour, settlesAt: thisHour + 3600, startPrice: start.price, snapshotHash: snapHash, promptHash,
        answers: answers.map(({ player, call, confidence, reason, valid }) => ({ player, call, confidence, reason, valid })) };
      const round = {
        id, status: "open", pair: PAIR.name, pool: PAIR.pool, question: QUESTION,
        opensAt: thisHour, opensAtIso: iso(thisHour), settlesAt: thisHour + 3600, settlesAtIso: iso(thisHour + 3600), sealedAtIso: iso(Math.floor(Date.now() / 1000)),
        startPrice: start.price, startBlock: start.block, startTx: start.tx,
        snapshot: snap, snapshotHash: snapHash, system: SYSTEM, promptHash,
        answers, seal: { algorithm: "sha256", of: "canonical JSON of the 'sealed' object", sealed, hash: sha256(canonical(sealed)) },
      };
      write(roundFile(id), round);
      log(`opened round ${id} at ${start.price.toFixed(2)} USDG · seal ${round.seal.hash.slice(0, 16)}…`);
    }
  }
}

// ---------- 2b. freeze holder polls that have closed ----------
// Each wallet's last vote counts, weighted by its PROVEN balance at this one moment, so moved tokens never count twice.
if (CONFIG.ballot && CONFIG.ballot.address) {
  const { rpc, getLogs } = await import("./lib.mjs");
  const TOKEN = "0x9d0bc8f9a8952aeb8d5f275dbf1e475c5e56b2cd", VOTED = "0x094f80829c509370abb2d421a078ba5926755d3de25d021dacf7bbd19853f7a2";
  const BAL = CONFIG.ballot.address, PDIR = path.join(DATA, "polls"); fs.mkdirSync(PDIR, { recursive: true });
  const call = async (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
  const count = parseInt(await call(BAL, "0x9207891d"), 16);
  const head = parseInt(await rpc("eth_blockNumber", []), 16);
  for (let id = 0; id < count; id++) {
    const f = path.join(PDIR, `${id}.json`); if (fs.existsSync(f)) continue;
    const pd = (await call(BAL, "0xac2f0074" + id.toString(16).padStart(64, "0"))).slice(2);
    const closesAt = parseInt(pd.slice(64, 128), 16), options = parseInt(pd.slice(128, 192), 16);
    if (now < closesAt) continue;
    const logs = await getLogs({ address: BAL, topics: [VOTED, "0x" + id.toString(16).padStart(64, "0")] }, CONFIG.ballot.fromBlock, head, 29000);
    const last = new Map(); for (const l of logs) last.set("0x" + l.topics[2].slice(26), parseInt(l.data, 16));
    const tally = new Array(options).fill(0), voters = new Array(options).fill(0), rows = [];
    for (const [voter, option] of last) {
      const bal = Number(BigInt(await call(TOKEN, "0x70a08231" + voter.slice(2).padStart(64, "0"))) / 10n ** 14n) / 1e4;
      tally[option] += bal; if (bal > 0) voters[option]++; rows.push({ voter, option, weight: bal });
    }
    write(f, { poll: id, ballot: BAL, closesAt: iso(closesAt), countedAt: iso(now), block: head, rule: "last vote per wallet, weighted by PROVEN balance at this block", tally, voters, votes: rows });
    log(`froze poll ${id}: ${tally.map((t) => Math.round(t)).join(" / ")}`);
  }
}

// ---------- 3. site files ----------
const all = fs.readdirSync(ROUNDS).filter((f) => f.endsWith(".json")).map((f) => read(path.join(ROUNDS, f))).sort((a, b) => a.id - b.id);
const board = new Map();
for (const r of all.filter((r) => r.status === "settled")) for (const a of r.answers) {
  const b = board.get(a.player) || { player: a.player, name: a.name, kind: a.kind, provider: a.provider, rounds: 0, hits: 0, invalid: 0, brierSum: 0, recent: [] };
  b.rounds++; b.hits += a.score.hit ? 1 : 0; b.invalid += a.valid ? 0 : 1; b.brierSum += a.score.brier; b.recent.push({ id: r.id, brier: a.score.brier, hit: a.score.hit });
  board.set(a.player, b);
}
const leaderboard = [...board.values()].map((b) => ({ player: b.player, name: b.name, kind: b.kind, provider: b.provider, rounds: b.rounds, hits: b.hits, invalid: b.invalid,
  hitRate: Math.round((b.hits / b.rounds) * 1000) / 1000, brier: Math.round((b.brierSum / b.rounds) * 10000) / 10000, recent: b.recent.slice(-24) }))
  .sort((a, b) => a.brier - b.brier || b.hitRate - a.hitRate);
write(path.join(DATA, "leaderboard.json"), { updatedAt: iso(now), settledRounds: all.filter((r) => r.status === "settled").length, scoring: "mean Brier score, lower is better; invalid answers count as 0.5 probability and never as a hit", players: leaderboard });
write(path.join(DATA, "index.json"), { updatedAt: iso(now), rounds: all.slice(-500).reverse().map((r) => ({ id: r.id, status: r.status, opensAt: r.opensAtIso, startPrice: r.startPrice, outcome: r.settlement?.outcome || null, seal: r.seal.hash })) });
// upsets: settled rounds where the coin flip was right and every AI model that answered was wrong
const upsets = all.filter((r) => r.status === "settled").map((r) => {
  const coin = r.answers.find((a) => a.player === "baseline/coin-flip"), ais = r.answers.filter((a) => a.kind === "ai" && a.valid);
  return coin && coin.score?.hit && ais.length && ais.every((a) => !a.score.hit) ? { id: r.id, settledAt: r.settlesAtIso, outcome: r.settlement.outcome, coin: coin.call, ai: ais.map((a) => ({ name: a.name, call: a.call, confidence: a.confidence })) } : null;
}).filter(Boolean);
write(path.join(DATA, "upsets.json"), { updatedAt: iso(now), rule: "coin flip right, every AI model that gave a valid answer wrong", upsets });
const latest = all.at(-1);
if (latest) write(path.join(DATA, "latest.json"), { updatedAt: iso(now), round: latest, previous: all.filter((r) => r.status === "settled").at(-1) || null });
log(`done · ${all.length} rounds · ${leaderboard.length} players on the board`);
