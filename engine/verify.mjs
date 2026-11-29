// Anyone can run this to check a round: node engine/verify.mjs data/rounds/<id>.json
// It recomputes the seal hash, rebuilds the snapshot from Robinhood Chain and re-checks the settlement.
import fs from "node:fs";
import { canonical, sha256 } from "./lib.mjs";
import { snapshot, priceAt } from "./snapshot.mjs";
const r = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const ok = (label, x) => { console.log(`${x ? "✓" : "✗"} ${label}`); if (!x) process.exitCode = 1; };
ok("seal hash matches the sealed answers", sha256(canonical(r.seal.sealed)) === r.seal.hash);
ok("sealed answers match the published answers", r.answers.every((a, i) => ["player", "call", "confidence", "reason", "valid"].every((k) => a[k] === r.seal.sealed.answers[i][k])));
const snap = await snapshot(r.opensAt);
ok("snapshot rebuilt from the chain matches", sha256(canonical(snap)) === r.snapshotHash);
ok("start price matches the chain", (await priceAt(r.opensAt)).price === r.startPrice);
if (r.status === "settled") {
  const end = await priceAt(r.settlesAt);
  ok("settlement price matches the chain", end.price === r.settlement.price);
  ok("outcome is correct", (end.price > r.startPrice ? "up" : "down") === r.settlement.outcome);
  for (const a of r.answers) { const p = a.valid ? (a.call === "up" ? a.confidence : 1 - a.confidence) : 0.5; const o = r.settlement.outcome === "up" ? 1 : 0; ok(`score of ${a.name}`, Math.abs(a.score.brier - Math.round((p - o) ** 2 * 10000) / 10000) < 1e-9); }
}
