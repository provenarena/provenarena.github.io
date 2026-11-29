// Reads one hour of swaps from the WETH/USDG Uniswap v3 pool on Robinhood Chain and turns them
// into a small, deterministic summary. This file is exactly what every model receives.
import { getLogs, lastBlockBefore, blockTime, iso } from "./lib.mjs";

export const PAIR = {
  name: "ETH/USDG",
  pool: "0x52e65b17fb6e5ba00ed806f37afcd2daa50271ca", // UniswapV3Pool, verified on Sourcify, 0.01% fee
  token0: { symbol: "WETH", address: "0x0bd7d308f8e1639fab988df18a8011f41eacad73", decimals: 18 },
  token1: { symbol: "USDG", address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", decimals: 6 },
};
const SWAP_V3 = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const Q96 = 2n ** 96n;

const int256 = (hex) => BigInt.asIntN(256, BigInt("0x" + hex));
/** USDG per 1 ETH from a v3 sqrtPriceX96. */
export function priceFromSqrt(sqrtP) {
  const s = Number(sqrtP) / Number(Q96);
  return s * s * 10 ** (PAIR.token0.decimals - PAIR.token1.decimals);
}

export function decodeSwap(l) {
  const d = l.data.slice(2);
  const a0 = int256(d.slice(0, 64)), a1 = int256(d.slice(64, 128)), sqrtP = BigInt("0x" + d.slice(128, 192));
  // pool perspective: a0 < 0 means the pool paid out WETH, so the trader bought ETH
  const eth = Math.abs(Number(a0)) / 1e18, usd = Math.abs(Number(a1)) / 1e6;
  return { block: parseInt(l.blockNumber, 16), tx: l.transactionHash, side: a0 < 0n ? "buy" : "sell", eth, usd, price: priceFromSqrt(sqrtP) };
}

/** Swaps with startTs <= time < endTs. Returns decoded swaps plus the block bounds used. */
export async function swapsBetween(startTs, endTs) {
  const fromBlock = (await lastBlockBefore(startTs)) + 1, toBlock = await lastBlockBefore(endTs);
  const logs = await getLogs({ address: PAIR.pool, topics: [SWAP_V3] }, fromBlock, toBlock);
  return { fromBlock, toBlock, swaps: logs.map(decodeSwap) };
}

const r2 = (x) => Math.round(x * 100) / 100, r4 = (x) => Math.round(x * 1e4) / 1e4;

/** Summary of the hour [endTs - 3600, endTs). */
export async function snapshot(endTs) {
  const startTs = endTs - 3600;
  const { fromBlock, toBlock, swaps } = await swapsBetween(startTs, endTs);
  if (!swaps.length) return { pair: PAIR.name, pool: PAIR.pool, from: iso(startTs), to: iso(endTs), fromBlock, toBlock, swaps: 0, note: "no swaps in this hour" };
  const t0 = await blockTime(fromBlock), t1 = await blockTime(toBlock), spb = (t1 - t0) / Math.max(1, toBlock - fromBlock);
  const minuteOf = (b) => Math.min(59, Math.max(0, Math.floor(((b - fromBlock) * spb) / 60)));
  const windows = Array.from({ length: 6 }, (_, i) => ({ minutes: `${i * 10}-${i * 10 + 10}`, swaps: 0, buys: 0, buyUsd: 0, sellUsd: 0, close: null }));
  let vol = 0, pv = 0, hi = -Infinity, lo = Infinity, buyUsd = 0, sellUsd = 0, buys = 0;
  for (const s of swaps) {
    const w = windows[Math.floor(minuteOf(s.block) / 10)];
    w.swaps++; if (s.side === "buy") { w.buys++; w.buyUsd += s.usd; buys++; buyUsd += s.usd; } else { w.sellUsd += s.usd; sellUsd += s.usd; }
    w.close = s.price; vol += s.usd; pv += s.price * s.usd; hi = Math.max(hi, s.price); lo = Math.min(lo, s.price);
  }
  let carry = swaps[0].price;
  for (const w of windows) { if (w.close == null) w.close = carry; carry = w.close; w.close = r2(w.close); w.buyUsd = r2(w.buyUsd); w.sellUsd = r2(w.sellUsd); }
  const biggest = [...swaps].sort((a, b) => b.usd - a.usd).slice(0, 5).map((s) => ({ side: s.side, usd: r2(s.usd), price: r2(s.price) }));
  return {
    pair: PAIR.name, pool: PAIR.pool, from: iso(startTs), to: iso(endTs), fromBlock, toBlock,
    open: r2(swaps[0].price), close: r2(swaps.at(-1).price), high: r2(hi), low: r2(lo), vwap: r2(pv / vol),
    changePct: r4(((swaps.at(-1).price - swaps[0].price) / swaps[0].price) * 100),
    swaps: swaps.length, buys, sells: swaps.length - buys, volumeUsd: r2(vol), buyUsd: r2(buyUsd), sellUsd: r2(sellUsd),
    windows, biggest,
  };
}

/** Price of the last swap strictly before `ts`, searching back up to `lookback` seconds. */
export async function priceAt(ts, lookback = 6 * 3600) {
  for (let back = 3600; back <= lookback; back += 3600) {
    const { swaps } = await swapsBetween(ts - back, ts);
    if (swaps.length) return { price: swaps.at(-1).price, block: swaps.at(-1).block, tx: swaps.at(-1).tx };
  }
  throw new Error("no swap found before " + iso(ts));
}
