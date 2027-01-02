// EVA language + image adapters. OFF by default: key alone never enables.
// LLM: EVA_LLM_ENABLED=true + EVA_LLM_ADMISSION=open + EVA_LLM_API_KEY
//      + EVA_LLM_BUDGET_FEN>0 + EVA_LLM_MAX_REQUESTS>0, base llm.eveapis.com
// Image: EVA_IMAGE_* likewise, base api.eveapis.com. Sale price = cost x1.8.
import { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG } from "./eva-llm-catalog";
export { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG };
import { quoteFromCostMicro, yuanToMicro } from "./money.ts";
import { sanitizeUpstreamDetail, upstreamHttpError } from "./upstream-error.ts";
import type { ChatMessage } from "./chat-vision.ts";
import { outputCap } from "./eva-llm-policy.ts";
import { internalModelCandidates } from "./public-model.ts";
export function evaLlmModel(id?: string | null) {
  return EVA_LLM_CATALOG.find((m) => m.id === id || m.upstream === id || (id ? internalModelCandidates(id).includes(m.id) : false)) ?? null;
}
export const EVA_IMAGE_UNAVAILABLE = new Set<string>(); // all open 2026-12-28
// 2026-12-30 patrol real-test confirmed offline (503 model_not_found,
// credits fully refunded): gpt-5.6-sol / gpt-5.6-terra removed from EVA
// catalog, gpt-6.1-terra lost the 语言大模型 group. Paused, entries kept
// (PR #94 pattern): unselectable in UI, submit rejected 503 pre-hold.
export const EVA_LLM_UNAVAILABLE = new Set([
  "eva-llm-gpt-5.6-sol",
  "eva-llm-gpt-5.6-terra",
  "eva-llm-gpt-6.1-terra",
]);
export function evaLlmUpstreamUnavailable(id?: string | null): boolean {
  if (!id) return false;
  if (EVA_LLM_UNAVAILABLE.has(id)) return true;
  const m = evaLlmModel(id);
  return Boolean(m && EVA_LLM_UNAVAILABLE.has(m.id));
}
// EVA-VERIFY-01: only real-test-verified models take paid submits
// (language codex-auto-review-ultrafast 2026-12-28 success 0.1 credit;
// image gemini-2.5-flash-image success 0.6). Others listed, disabled.
export const EVA_VERIFIED_LLM_MODELS = new Set(EVA_LLM_CATALOG.map((m) => m.id));
export const EVA_VERIFIED_IMAGE_MODELS = new Set(EVA_IMAGE_CATALOG.map((m) => m.id));
export function evaLlmVerified(id?: string | null) { return Boolean(id && EVA_VERIFIED_LLM_MODELS.has(id)) && !evaLlmUpstreamUnavailable(id); }
export function evaImageVerified(id?: string | null) { return Boolean(id && EVA_VERIFIED_IMAGE_MODELS.has(id)); }
// Spec-level: image verified only at 9:16 single image (2026-12-28
// real test); other aspects -> 503 no charge. LLM verified model is
// per-call; empty upstream text is never charged (route refunds).
export const EVA_VERIFIED_IMAGE_ASPECT = "9:16";
export function evaImageSpecVerified(id: string, aspect: string): boolean {
  return evaImageVerified(id) && Boolean(aspect);
}
export function evaImageModel(id?: string | null) {
  return EVA_IMAGE_CATALOG.find((m) => m.id === id || m.upstream === id || (id ? internalModelCandidates(id).includes(m.id) : false)) ?? null;
}
function num(name: string) { const n = Number(process.env[name] || 0); return Number.isFinite(n) && n > 0 ? n : 0; }
export function evaLlmKeyConfigured() { return Boolean(process.env.EVA_LLM_API_KEY?.trim()); }
// Claude family uses the claude-standard group key when configured
// (EVA_CLAUDE_API_KEY); falls back to the shared language key.
export function evaLlmApiKey(m: { family: string }): string {
  if (m.family === "claude") {
    const k = process.env.EVA_CLAUDE_API_KEY?.trim();
    if (k) return k;
  }
  return process.env.EVA_LLM_API_KEY?.trim() || "";
}
export function evaImageKeyConfigured() { return Boolean(process.env.EVA_IMAGE_API_KEY?.trim()); }
export function evaLlmRealEnabled(model?: { family: string }) {
  const configured = model ? Boolean(evaLlmApiKey(model)) : evaLlmKeyConfigured() || Boolean(process.env.EVA_CLAUDE_API_KEY?.trim());
  return process.env.EVA_LLM_ENABLED === "true" && process.env.EVA_LLM_ADMISSION === "open"
    && configured && num("EVA_LLM_BUDGET_FEN") > 0 && num("EVA_LLM_MAX_REQUESTS") > 0;
}
export function evaImageRealEnabled() {
  return process.env.EVA_IMAGE_ENABLED === "true" && process.env.EVA_IMAGE_ADMISSION === "open"
    && evaImageKeyConfigured() && num("EVA_IMAGE_BUDGET_FEN") > 0 && num("EVA_IMAGE_MAX_REQUESTS") > 0;
}
const LLM_BASE = "https://llm.eveapis.com/v1";
const IMAGE_BASE = "https://api.eveapis.com/v1";
export function evaLlmBaseUrl(): string | null {
  const raw = (process.env.EVA_LLM_BASE_URL || LLM_BASE).trim().replace(/\/+$/, "");
  return raw === LLM_BASE ? raw : null;
}
export function evaImageBaseUrl(): string | null {
  const raw = (process.env.EVA_IMAGE_BASE_URL || IMAGE_BASE).trim().replace(/\/+$/, "");
  return raw === IMAGE_BASE ? raw : null;
}
// Credits: 1 yuan = 10 credits, sale = cost x1.8, ceil to 0.1, min 0.1.
export function saleCredits(costYuan: number): number {
  return quoteFromCostMicro(yuanToMicro(costYuan)).credits;
}
export function saleCreditsFromMicro(costMicro: number): number {
  return quoteFromCostMicro(costMicro).credits;
}
export function evaLlmPriceKnown(m: { inputYuanPerM: number | null; outputYuanPerM: number | null; yuanPerCall: number | null }) {
  return m.yuanPerCall !== null || (m.inputYuanPerM !== null && m.outputYuanPerM !== null);
}
// Freeze amount: fixed-price models freeze their sale price; token
// models freeze the cap (holdCredits) and settle by actual usage,
// refunding the difference (0028 billed<=held partial release).
export function evaImageQuoteCredits(id: string): number | null {
  const m = evaImageModel(id);
  if (!m || m.yuanPerImage === null) return null;
  return m.tokenRates ? m.tokenRates.holdCredits : saleCredits(m.yuanPerImage);
}
export function evaImageSupportedAspects(id: string): string[] | null {
  return evaImageModel(id)?.aspects ?? null;
}
export function evaImageAspectSupported(id: string, aspect: string): boolean {
  const aspects = evaImageSupportedAspects(id);
  return !aspects || aspects.includes(aspect);
}
export type EvaImageUsage = Record<string, unknown>;
// Actual billed credits for token models from upstream usage, capped
// at the hold, ceil to 0.1, min 0.1. Null when usage is missing or
// unusable (caller settles at the displayed estimate and records it). Cost micro:
// tokens x yuanPerM (yuan/1M tokens -> micro-yuan per token = rate).
export function evaImageTokenBilledCredits(id: string, usage: unknown, holdCredits: number): number | null {
  const m = evaImageModel(id);
  const r = m?.tokenRates;
  if (!r || !usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  const num = (v: unknown) => ((typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);
  const details = (u.input_tokens_details ?? u.prompt_tokens_details) as Record<string, unknown> | undefined;
  const input = num(u.input_tokens) ?? num(u.prompt_tokens);
  const output = num(u.output_tokens) ?? num(u.completion_tokens);
  const total = num(u.total_tokens);
  let costMicro: number | null = null;
  if (r.totalYuanPerM !== undefined) {
    const tokens = total ?? (input !== null && output !== null ? input + output : null);
    if (tokens !== null && tokens > 0) costMicro = tokens * r.totalYuanPerM;
  } else if (output !== null && output > 0) {
    const cached = num(details?.cached_tokens) ?? num(u.cached_tokens) ?? 0;
    const imageIn = num(details?.image_tokens) ?? num(u.image_tokens) ?? 0;
    const textIn = num(details?.text_tokens) ?? num(u.text_tokens)
      ?? Math.max(0, (input ?? 0) - cached - imageIn);
    const parts: [number, number | undefined][] = [
      [textIn, r.textYuanPerM], [imageIn, r.imageYuanPerM],
      [cached, r.cachedYuanPerM], [output ?? 0, r.outputYuanPerM],
    ];
    if (parts.some(([t, rate]) => t > 0 && rate === undefined)) return null;
    const sum = parts.reduce((acc, [t, rate]) => acc + t * (rate ?? 0), 0);
    if (sum > 0) costMicro = sum;
  }
  if (costMicro === null) return null;
  return Math.min(holdCredits, saleCreditsFromMicro(Math.round(costMicro)));
}
// Public views: sale credits only, never purchase price/margin/secret state.
export function evaLlmPublicModels() {
  return [...EVA_LLM_CATALOG].sort((a, b) => Number(evaLlmVerified(b.id)) - Number(evaLlmVerified(a.id))).map((m) => ({
    id: m.id, name: m.name, family: m.family, upstreamUnavailable: evaLlmUpstreamUnavailable(m.id),
    enabled: evaLlmRealEnabled(m) && evaLlmPriceKnown(m) && evaLlmVerified(m.id),
    priceKnown: evaLlmPriceKnown(m),
    inputCreditsPerM: m.inputYuanPerM === null ? null : saleCredits(m.inputYuanPerM),
    outputCreditsPerM: m.outputYuanPerM === null ? null : saleCredits(m.outputYuanPerM),
    creditsPerCall: m.yuanPerCall === null ? null : saleCredits(m.yuanPerCall),
  }));
}
export function evaImagePublicModels() {
  return [...EVA_IMAGE_CATALOG].sort((a, b) => Number(evaImageVerified(b.id)) - Number(evaImageVerified(a.id))).map((m) => ({
    id: m.id, name: m.name, family: m.family, enabled: evaImageRealEnabled() && m.yuanPerImage !== null && evaImageVerified(m.id) && !EVA_IMAGE_UNAVAILABLE.has(m.id),
    priceKnown: m.yuanPerImage !== null,
    // Token models display the estimate; the freeze cap is separate.
    creditsPerImage: m.tokenRates ? m.tokenRates.estimateCredits : evaImageQuoteCredits(m.id),
    ...(m.aspects ? { aspects: m.aspects } : {}),
    ...(m.tokenRates ? {
      holdCredits: m.tokenRates.holdCredits,
      billingNote: `按实际Token结算，预估${m.tokenRates.estimateCredits}积分/次，先冻结${m.tokenRates.holdCredits}积分封顶，退还差额。无用量数据时按预估结算`,
    } : {}),
  }));
}
export async function evaChat(modelId: string, messages: ChatMessage[]) {
  const m = evaLlmModel(modelId);
  if (!m) throw Error("model");
  if (!evaLlmRealEnabled(m) || !evaLlmBaseUrl()) throw Error("disabled");
  const res = await fetch(`${evaLlmBaseUrl()}/chat/completions`, {
    method: "POST", redirect: "manual",
    headers: { Authorization: `Bearer ${evaLlmApiKey(m)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: m.upstream, messages, stream: false, max_tokens: outputCap(modelId) }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw await upstreamHttpError("llm", res);
  const data = (await res.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
  const fr = data.choices?.[0]?.finish_reason ?? null;
  if (fr && fr !== "stop" && fr !== "length") throw Error(`finish_${fr}`);
  return { text: data.choices?.[0]?.message?.content ?? "", usage: data.usage ?? null, finishReason: fr };
}
// Official EVA image bodies differ per family (docs 2026-12-26):
// - Seedream 5.5/5.0 tier lines: resolution "WxH", ratio/aspect_ratio
//   are rejected ("ratio is not supported").
// - GPT Image: JSON n/size.
// - Midjourney (generic/X/v9): resolution 1K/2K + aspect_ratio,
//   async /midjourney/tasks. Its supported list does NOT include
//   midjourney-v8.2-jm (400 invalid_request 2026-12-28).
// - midjourney-v8.2-jm (official channel, EVA pricing description):
//   POST /v1/images/generations, default async, fixed n=4,
//   size=<aspect ratio>, resolution 1K, poll
//   GET /v1/images/generations/{id}. Cost ¥0.132/image x4.
// - Gemini/Grok etc: aspect_ratio (gemini-2.5-flash-image verified).
// - 2027-01-02 additions (EVA pricing descriptions, not yet real-tested):
//   mango-4/mango-v3-pro lock resolution "1k" + aspect_ratio;
//   soul-2-standard lock resolution "720p", n=1, aspect_ratio;
//   muse-image takes ratio (not aspect_ratio);
//   midjourney-v7 goes through /v1/images/generations like v8.2-jm
//   (size=<aspect>, resolution 1K) but n=1 for one 4-image set;
//   gpt-image-2-token / gpt-image-2.6-sunburst-token use GPT size.
const ASPECT_PIXELS: Record<string, string> = {
  "9:16": "768x1365", "16:9": "1365x768", "1:1": "1024x1024",
  "3:4": "896x1195", "4:3": "1195x896", "21:9": "1536x658",
  "2:3": "832x1248", "3:2": "1248x832", "4:5": "912x1140", "5:4": "1140x912",
};
export function evaImageBody(upstream: string, prompt: string, aspect: string) {
  const px = ASPECT_PIXELS[aspect] ?? "1024x1024";
  if (upstream === "midjourney-v8.2-jm")
    return { model: upstream, prompt, size: aspect, resolution: "1K", n: 4 };
  if (upstream === "midjourney-v7")
    return { model: upstream, prompt, size: aspect, resolution: "1K", n: 1 };
  if (upstream === "mango-4" || upstream === "mango-v3-pro")
    return { model: upstream, prompt, n: 1, resolution: "1k", aspect_ratio: aspect };
  if (upstream === "soul-2-standard")
    return { model: upstream, prompt, n: 1, resolution: "720p", aspect_ratio: aspect };
  if (upstream === "muse-image")
    return { model: upstream, prompt, n: 1, ratio: aspect };
  if (/^midjourney/i.test(upstream))
    return { model: upstream, prompt, resolution: "1K", aspect_ratio: aspect, n: 1 };
  if (/seedream/i.test(upstream))
    return { model: upstream, prompt, n: 1, resolution: px };
  if (/^gpt-image/i.test(upstream))
    return { model: upstream, prompt, n: 1, size: px };
  return { model: upstream, prompt, n: 1, aspect_ratio: aspect };
}
function imageUrls(data: Record<string, unknown>): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === "string" && /^https:\/\//.test(v)) out.push(v);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.url === "string") out.push(o.url);
      else if (typeof o.b64_json === "string") out.push(`data:image/png;base64,${o.b64_json}`);
    }
  };
  for (const k of ["data", "images", "urls"]) {
    const v = data[k];
    if (Array.isArray(v)) v.forEach(push); else push(v);
  }
  push(data.url); push(data.image_url);
  for (const nested of [data.result, data.data]) {
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const result = nested as Record<string, unknown>;
      for (const key of ["data", "images", "urls"]) {
        const list = result[key];
        if (Array.isArray(list)) list.forEach(push);
      }
      push(result.url); push(result.image_url);
    }
  }
  return [...new Set(out)];
}
async function evaMidjourneyGenerate(upstream: string, prompt: string, aspect: string) {
  const key = process.env.EVA_IMAGE_API_KEY!.trim();
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const res = await fetch("https://api.eveapis.com/midjourney/tasks", {
    method: "POST", redirect: "manual", headers,
    body: JSON.stringify(evaImageBody(upstream, prompt, aspect)),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw await upstreamHttpError("mj_submit", res);
  const data = (await res.json()) as Record<string, unknown>;
  const direct = imageUrls(data);
  if (direct.length) return { images: direct, usage: null as EvaImageUsage | null };
  const id = data.id ?? data.task_id;
  if (typeof id !== "string" || !id)
    throw Error(`mj_no_id:keys=${Object.keys(data).slice(0, 12).join(",")}`);
  // Poll 5s up to ~9min (image job lease is 600s). Timeout keeps the
  // task id in the error so it can be reconciled, never resubmitted.
  for (let i = 0; i < 108; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const q = await fetch(`https://api.eveapis.com/midjourney/tasks/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${key}` }, redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });
    if (!q.ok) throw await upstreamHttpError("mj_query", q);
    const d = (await q.json()) as Record<string, unknown>;
    const status = String(d.status ?? "").toUpperCase();
    if (status === "SUCCESS" || status === "COMPLETED" || status === "SUCCEEDED") {
      const urls = imageUrls(d);
      if (urls.length) return { images: urls, usage: null as EvaImageUsage | null };
      throw Error(`mj_empty_result:task=${id}`);
    }
    if (status === "FAILURE" || status === "FAILED" || status === "ERROR")
      throw Error(`mj_failed:task=${id}:${sanitizeUpstreamDetail(String(d.fail_reason ?? d.error ?? ""))}`);
  }
  throw Error(`mj_timeout:task=${id}`);
}

function usageOf(data: Record<string, unknown>): EvaImageUsage | null {
  const nested = Array.isArray(data.data) ? data.data[0] : data.data;
  for (const source of [data, data.result, nested]) {
    const usage = (source as Record<string, unknown> | undefined)?.usage;
    if (usage && typeof usage === "object" && !Array.isArray(usage)) return usage as EvaImageUsage;
  }
  return null;
}
// /v1/images/generations with async-id polling (midjourney-v8.2-jm,
// midjourney-v7, and sunburst-token with X-EVA-Async: 1). Direct
// data[] multi-image responses and polled results both carry usage
// through for token settlement.
async function evaImagesAsyncGenerate(upstream: string, prompt: string, aspect: string, asyncHeader = false) {
  const key = process.env.EVA_IMAGE_API_KEY!.trim();
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (asyncHeader) headers["X-EVA-Async"] = "1";
  const base = evaImageBaseUrl()!;
  const tag = upstream === "midjourney-v8.2-jm" ? "mj82" : "imgasync";
  const res = await fetch(`${base}/images/generations`, {
    method: "POST", redirect: "manual", headers,
    body: JSON.stringify(evaImageBody(upstream, prompt, aspect)),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw await upstreamHttpError(`${tag}_submit`, res);
  const data = (await res.json()) as Record<string, unknown>;
  const direct = imageUrls(data);
  if (direct.length) return { images: direct, usage: usageOf(data) };
  const id = data.id ?? data.task_id ?? data.request_id;
  if (typeof id !== "string" || !id)
    throw Error(`${tag}_no_id:keys=${Object.keys(data).slice(0, 12).join(",")}`);
  for (let i = 0; i < 108; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const q = await fetch(`${base}/images/generations/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${key}` }, redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });
    if (!q.ok) throw await upstreamHttpError(`${tag}_query`, q);
    const d = (await q.json()) as Record<string, unknown>;
    const urls = imageUrls(d);
    if (urls.length) return { images: urls, usage: usageOf(d) };
    const status = String(d.status ?? "").toUpperCase();
    if (status === "FAILURE" || status === "FAILED" || status === "ERROR")
      throw Error(`${tag}_failed:task=${id}:${sanitizeUpstreamDetail(JSON.stringify(d.error ?? d.fail_reason ?? ""))}`);
    if (status === "SUCCESS" || status === "COMPLETED" || status === "SUCCEEDED")
      throw Error(`${tag}_empty_result:task=${id}`);
  }
  throw Error(`${tag}_timeout:task=${id}`);
}
export async function evaImageGenerate(modelId: string, prompt: string, aspect: string) {
  const m = evaImageModel(modelId);
  if (!m) throw Error("model");
  if (!evaImageRealEnabled() || !evaImageBaseUrl()) throw Error("disabled");
  if (m.upstream === "midjourney-v8.2-jm" || m.upstream === "midjourney-v7")
    return evaImagesAsyncGenerate(m.upstream, prompt, aspect);
  if (m.upstream === "gpt-image-2.6-sunburst-token")
    return evaImagesAsyncGenerate(m.upstream, prompt, aspect, true);
  if (/^midjourney/i.test(m.upstream)) return evaMidjourneyGenerate(m.upstream, prompt, aspect);
  const res = await fetch(`${evaImageBaseUrl()}/images/generations`, {
    method: "POST", redirect: "manual",
    headers: { Authorization: `Bearer ${process.env.EVA_IMAGE_API_KEY!.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify(evaImageBody(m.upstream, prompt, aspect)),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw await upstreamHttpError("image", res);
  const data = (await res.json()) as Record<string, unknown>;
  const images = imageUrls(data);
  if (!images.length)
    throw Error(`image_empty_result:keys=${Object.keys(data).slice(0, 12).join(",")}`);
  return { images, usage: usageOf(data) };
}

// SPEED-B: upstream SSE streaming. Yields text deltas; final event
// carries usage when upstream sends it (stream_options.include_usage).
export async function* evaChatStream(modelId: string, messages: ChatMessage[]) {
  const m = evaLlmModel(modelId);
  if (!m) throw Error("model");
  if (!evaLlmRealEnabled(m) || !evaLlmBaseUrl()) throw Error("disabled");
  const res = await fetch(`${evaLlmBaseUrl()}/chat/completions`, {
    method: "POST", redirect: "manual",
    headers: { Authorization: `Bearer ${evaLlmApiKey(m)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: m.upstream, messages, stream: true, stream_options: { include_usage: true }, max_tokens: outputCap(modelId) }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok || !res.body) throw await upstreamHttpError("llm_stream", res);
  const reader = res.body.getReader();
  const dec = new TextDecoder("utf-8", { fatal: true });
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw Error("stream_interrupted");
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (/^event:\s*error$/i.test(line)) throw Error("stream_error");
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        const j = JSON.parse(data);
        const choice = j.choices?.[0];
        if (j.error) throw Error("stream_error");
        const fr = choice?.finish_reason;
        if (fr && fr !== "stop" && fr !== "length") throw Error(`finish_${fr}`);
        const delta = choice?.delta?.content;
        if (typeof delta === "string" && delta) yield { delta };
        if (fr) yield { finishReason: fr };
        if (j.usage) yield { usage: j.usage };
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
