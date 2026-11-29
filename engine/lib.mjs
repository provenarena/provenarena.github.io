// Shared helpers: Robinhood Chain RPC, block-at-time search, canonical JSON and SHA-256.
import { createHash } from "node:crypto";

export const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function rpc(method, params) {
  let last;
  for (let k = 0; k < 8; k++) {
    try {
      const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await res.json();
      if (j.error) { last = new Error(`${method}: ${j.error.message}`); if (/spans|range|exceed/i.test(j.error.message)) throw last; await sleep(1200 * (k + 1)); continue; }
      return j.result;
    } catch (e) { last = e; if (/spans|range|exceed/i.test(e.message)) throw e; await sleep(1200 * (k + 1)); }
  }
  throw last;
}

const tsCache = new Map();
export async function blockTime(n) {
  if (tsCache.has(n)) return tsCache.get(n);
  const b = await rpc("eth_getBlockByNumber", ["0x" + n.toString(16), false]);
  const t = parseInt(b.timestamp, 16); tsCache.set(n, t); return t;
}

/** The last block whose timestamp is strictly before `ts` (unix seconds). */
export async function lastBlockBefore(ts) {
  const head = parseInt(await rpc("eth_blockNumber", []), 16);
  if ((await blockTime(head)) < ts) throw new Error("that time is in the future for this chain");
  let lo = Math.max(0, head - 2_000_000), hi = head; // ~2.9 days back at ~0.125 s per block
  while ((await blockTime(lo)) >= ts) { hi = lo; lo = Math.max(0, lo - 2_000_000); if (lo === 0) break; }
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if ((await blockTime(mid)) < ts) lo = mid; else hi = mid; }
  return lo;
}

/** eth_getLogs over any range, split into chunks the RPC accepts. */
export async function getLogs(filter, from, to, chunk = 20000) {
  const out = [];
  for (let a = from; a <= to; a += chunk) {
    const b = Math.min(to, a + chunk - 1);
    out.push(...(await rpc("eth_getLogs", [{ ...filter, fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16) }])));
  }
  return out;
}

/** JSON with sorted keys and no whitespace, so the same data always gives the same bytes. */
export function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
  return JSON.stringify(v);
}
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const hourId = (ts) => Math.floor(ts / 3600);
export const iso = (ts) => new Date(ts * 1000).toISOString().replace(".000Z", "Z");
