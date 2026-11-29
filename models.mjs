// The players. Two honest baselines that need no API key, plus AI models from any provider whose
// key is present in the environment. Every player gets the same prompt and must answer in the same JSON.
import { sha256 } from "./lib.mjs";

export const QUESTION = "Will the ETH/USDG price on Robinhood Chain be higher at the next full hour than it is now?";

export const SYSTEM = [
  "You are taking part in a public forecasting arena. Your answer is published word for word and scored.",
  "You get a summary of the last hour of swaps in the WETH/USDG Uniswap v3 pool on Robinhood Chain.",
  "Question: will the price at the next full hour be higher than the 'close' price in the summary?",
  "Answer with JSON only, no other text: {\"call\":\"up\" or \"down\",\"confidence\":a number from 0.5 to 1,\"reason\":\"one or two sentences, under 280 characters\"}.",
  "confidence is how likely you think your call is right. 0.5 means a coin flip. Being confident and wrong costs more than being unsure.",
].join("\n");

export const userPrompt = (snap) => "Last hour summary (prices in USDG per ETH, times in UTC):\n" + JSON.stringify(snap);

/** Parse and validate a model reply. Returns null if it breaks the format. */
export function parseAnswer(text) {
  if (!text) return null;
  const m = String(text).match(/\{[\s\S]*\}/); if (!m) return null;
  let o; try { o = JSON.parse(m[0]); } catch { return null; }
  const call = String(o.call || "").toLowerCase();
  const c = Number(o.confidence);
  if (!["up", "down"].includes(call) || !(c >= 0.5 && c <= 1)) return null;
  return { call, confidence: Math.round(c * 1000) / 1000, reason: String(o.reason || "").replace(/\s+/g, " ").trim().slice(0, 280) };
}

// ---------------- baselines ----------------
const BASELINES = [
  {
    id: "baseline/coin-flip", name: "Coin flip", kind: "baseline", provider: "none",
    // a fair coin decided by the snapshot hash, always 50% sure: the score any guesser gets for free
    answer: async (snap) => ({ call: parseInt(sha256(JSON.stringify(snap)).slice(-1), 16) % 2 ? "up" : "down", confidence: 0.5, reason: "A fair coin. This is the score you get for free." }),
  },
  {
    id: "baseline/momentum", name: "Momentum rule", kind: "baseline", provider: "none",
    // a one-line rule: follow the direction of the last 20 minutes
    answer: async (snap) => {
      const w = snap.windows || []; if (w.length < 3) return { call: "up", confidence: 0.5, reason: "Not enough data, coin flip." };
      const up = w[5].close >= w[3].close;
      return { call: up ? "up" : "down", confidence: 0.55, reason: `Rule: follow the last 20 minutes (${w[3].close} → ${w[5].close}).` };
    },
  },
];

// ---------------- providers ----------------
export const AVAILABLE = {}; // model ids each provider offers this run (names only)
async function getJSON(url, opts = {}, ms = 45000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: ac.signal }); const txt = await r.text(); if (!r.ok) throw new Error(`${r.status} ${txt.slice(0, 200)}`); return JSON.parse(txt); }
  finally { clearTimeout(t); }
}

// candidates in preference order: for each preferred name, the exact id, then ids that start with it
// (a "flash" prefix never picks a "lite" model, and media/embedding models are skipped)
const candidates = (available, prefs) => [...new Set(prefs.flatMap((p) => [
  ...available.filter((a) => a === p),
  ...available.filter((a) => a !== p && a.startsWith(p) && (p.includes("lite") || !a.includes("lite")) && !/embed|tts|image|audio|live|vision/i.test(a)).sort().reverse(),
]))];
const pick = (available, prefs) => candidates(available, prefs)[0];

/** OpenAI-compatible providers (Groq, OpenRouter, ...). */
function openAICompat({ provider, base, key, prefs, label }) {
  return async () => {
    const list = await getJSON(base + "/models", { headers: { authorization: "Bearer " + key } });
    const ids = (list.data || []).map((m) => m.id);
    let chosen = [...new Set(prefs.map((group) => pick(ids, group)).filter(Boolean))];
    // free model lists change often: if a preferred one is gone, fill the slot with another free chat model
    if (provider === "openrouter" && chosen.length < prefs.length) {
      const spare = ids.filter((m) => m.endsWith(":free") && !chosen.includes(m) && /instruct|chat|llama|qwen|mistral|gemma|deepseek/i.test(m));
      chosen = chosen.concat(spare.slice(0, prefs.length - chosen.length));
    }
    return chosen.map((model) => ({
      id: `${provider}/${model}`, name: label(model), kind: "ai", provider, model,
      answer: async (snap) => {
        const j = await getJSON(base + "/chat/completions", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" },
          body: JSON.stringify({ model, temperature: 0, max_tokens: 4000, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: userPrompt(snap) }] }) });
        return { raw: j.choices?.[0]?.message?.content ?? "" };
      },
    }));
  };
}

function gemini({ key, prefs }) {
  const base = "https://generativelanguage.googleapis.com/v1beta";
  const call = async (model, snap) => {
    const j = await getJSON(`${base}/models/${model}:generateContent`, { method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(model.startsWith("gemma")
        ? { contents: [{ role: "user", parts: [{ text: SYSTEM + "\n\n" + userPrompt(snap) }] }], generationConfig: { temperature: 0, maxOutputTokens: 1024 } }
        : { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: userPrompt(snap) }] }], generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 8192 } }) });
    return j.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? "";
  };
  return async () => {
    const list = await getJSON(`${base}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
    const ids = (list.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
    AVAILABLE.google = ids;
    const used = new Set();
    return prefs.map((group) => candidates(ids, group)).filter((c) => c.length).map((cands, slot) => {
      const player = { id: `google/slot${slot + 1}`, name: cands[0], kind: "ai", provider: "google", model: cands[0] };
      player.answer = async (snap) => {
        let lastErr;
        for (const model of cands) {
          if (used.has(model)) continue;
          try { const raw = await call(model, snap); used.add(model); player.model = model; player.name = model; player.id = `google/${model}`; return { raw }; }
          catch (e) { lastErr = e; if (!/\b(404|400|403)\b|not found|no longer available|not supported/i.test(e.message)) throw e; }
        }
        throw lastErr || new Error("no usable model");
      };
      return player;
    });
  };
}

/** All players available with the keys in this environment. Preference lists are tried in order. */
export async function players(config, log = console.log) {
  const out = [...BASELINES];
  const env = process.env;
  const sources = [];
  if (env.GROQ_API_KEY) sources.push(["groq", openAICompat({ provider: "groq", base: env.GROQ_BASE_URL || "https://api.groq.com/openai/v1", key: env.GROQ_API_KEY, prefs: config.groq, label: (m) => m })]);
  if (env.GEMINI_API_KEY) sources.push(["google", gemini({ key: env.GEMINI_API_KEY, prefs: config.google })]);
  if (env.OPENROUTER_API_KEY) sources.push(["openrouter", openAICompat({ provider: "openrouter", base: "https://openrouter.ai/api/v1", key: env.OPENROUTER_API_KEY, prefs: config.openrouter, label: (m) => m })]);
  for (const [name, load] of sources) {
    try { const ps = await load(); out.push(...ps); log(`${name}: ${ps.map((p) => p.model).join(", ") || "no preferred model available"}`); }
    catch (e) { log(`${name}: could not list models (${e.message.slice(0, 120)})`); }
  }
  return out;
}

/** Ask one player. A timeout, an error or a broken format is recorded as an invalid answer. */
export async function ask(player, snap) {
  const t0 = Date.now();
  try {
    const r = await player.answer(snap);
    const parsed = r.raw !== undefined ? parseAnswer(r.raw) : r;
    return { player: player.id, name: player.name, kind: player.kind, provider: player.provider, model: player.model || null, ms: Date.now() - t0,
      valid: !!parsed, ...(parsed || { call: null, confidence: null, reason: null }), raw: r.raw !== undefined ? String(r.raw).slice(0, 2000) : null };
  } catch (e) {
    return { player: player.id, name: player.name, kind: player.kind, provider: player.provider, model: player.model || null, ms: Date.now() - t0, valid: false, call: null, confidence: null, reason: null, error: String(e.message).slice(0, 300) };
  }
}

/** One tiny request per candidate model, so a poll only offers models this key can really use. No answers are scored. */
export async function probe(models) {
  const key = process.env.GEMINI_API_KEY, out = {};
  if (!key) return out;
  for (const m of models) {
    try {
      const j = await getJSON(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Reply with the single word OK." }] }], generationConfig: { maxOutputTokens: 512 } }) }, 30000);
      out[m] = j.candidates?.length ? "ok" : "empty reply";
    } catch (e) { out[m] = String(e.message).slice(0, 120); }
  }
  return out;
}
