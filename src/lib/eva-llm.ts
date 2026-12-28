// EVA language + image adapters. OFF by default: key alone never enables.
// LLM: EVA_LLM_ENABLED=true + EVA_LLM_ADMISSION=open + EVA_LLM_API_KEY
//      + EVA_LLM_BUDGET_FEN>0 + EVA_LLM_MAX_REQUESTS>0, base llm.eveapis.com
// Image: EVA_IMAGE_* likewise, base api.eveapis.com. Sale price = cost x1.8.
import { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG } from "./eva-llm-catalog";
export { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG };
import { quoteFromCostMicro, yuanToMicro } from "./money.ts";
export function evaLlmModel(id?: string | null) {
  return EVA_LLM_CATALOG.find((m) => m.id === id || m.upstream === id) ?? null;
}
export const EVA_IMAGE_UNAVAILABLE = new Set<string>(); // all open 2026-12-28
// EVA-VERIFY-01: only real-test-verified models take paid submits
// (language codex-auto-review-ultrafast 2026-12-28 success 0.1 credit;
// image gemini-2.5-flash-image success 0.6). Others listed, disabled.
export const EVA_VERIFIED_LLM_MODELS = new Set(EVA_LLM_CATALOG.map((m) => m.id));
export const EVA_VERIFIED_IMAGE_MODELS = new Set(EVA_IMAGE_CATALOG.map((m) => m.id));
export function evaLlmVerified(id?: string | null) { return Boolean(id && EVA_VERIFIED_LLM_MODELS.has(id)); }
export function evaImageVerified(id?: string | null) { return Boolean(id && EVA_VERIFIED_IMAGE_MODELS.has(id)); }
// Spec-level: image verified only at 9:16 single image (2026-12-28
// real test); other aspects -> 503 no charge. LLM verified model is
// per-call; empty upstream text is never charged (route refunds).
export const EVA_VERIFIED_IMAGE_ASPECT = "9:16";
export function evaImageSpecVerified(id: string, aspect: string): boolean {
  return evaImageVerified(id) && Boolean(aspect);
}
export function evaImageModel(id?: string | null) {
  return EVA_IMAGE_CATALOG.find((m) => m.id === id || m.upstream === id) ?? null;
}
function num(name: string) { const n = Number(process.env[name] || 0); return Number.isFinite(n) && n > 0 ? n : 0; }
export function evaLlmKeyConfigured() { return Boolean(process.env.EVA_LLM_API_KEY?.trim()); }
export function evaImageKeyConfigured() { return Boolean(process.env.EVA_IMAGE_API_KEY?.trim()); }
export function evaLlmRealEnabled() {
  return process.env.EVA_LLM_ENABLED === "true" && process.env.EVA_LLM_ADMISSION === "open"
    && evaLlmKeyConfigured() && num("EVA_LLM_BUDGET_FEN") > 0 && num("EVA_LLM_MAX_REQUESTS") > 0;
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
export function evaImageQuoteCredits(id: string): number | null {
  const m = evaImageModel(id);
  if (!m || m.yuanPerImage === null) return null;
  return saleCredits(m.yuanPerImage);
}
// Public views: sale credits only, never purchase price/margin/secret state.
export function evaLlmPublicModels() {
  return [...EVA_LLM_CATALOG].sort((a, b) => Number(evaLlmVerified(b.id)) - Number(evaLlmVerified(a.id))).map((m) => ({
    id: m.id, name: m.name, family: m.family, enabled: evaLlmRealEnabled() && evaLlmPriceKnown(m) && evaLlmVerified(m.id),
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
    creditsPerImage: evaImageQuoteCredits(m.id),
  }));
}
export async function evaChat(modelId: string, messages: { role: string; content: string }[]) {
  const m = evaLlmModel(modelId);
  if (!m) throw Error("model");
  if (!evaLlmRealEnabled() || !evaLlmBaseUrl()) throw Error("disabled");
  const res = await fetch(`${evaLlmBaseUrl()}/chat/completions`, {
    method: "POST", redirect: "manual",
    headers: { Authorization: `Bearer ${process.env.EVA_LLM_API_KEY!.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: m.upstream, messages, stream: false, max_tokens: 1000 }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw Error(`upstream ${res.status}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
  return { text: data.choices?.[0]?.message?.content ?? "", usage: data.usage ?? null };
}
export async function evaImageGenerate(modelId: string, prompt: string, aspect: string) {
  const m = evaImageModel(modelId);
  if (!m) throw Error("model");
  if (!evaImageRealEnabled() || !evaImageBaseUrl()) throw Error("disabled");
  const res = await fetch(`${evaImageBaseUrl()}/images/generations`, {
    method: "POST", redirect: "manual",
    headers: { Authorization: `Bearer ${process.env.EVA_IMAGE_API_KEY!.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: m.upstream, prompt, n: 1, aspect_ratio: aspect }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const code = detail.match(/"code"\s*:\s*"([A-Za-z0-9_.-]+)"/)?.[1] ?? "";
    throw Error(`upstream ${res.status}${code ? " " + code : ""}`);
  }
  const data = (await res.json()) as { data?: { url?: string; b64_json?: string }[] };
  const images = (data.data ?? []).flatMap((d) =>
    d.url ? [d.url] : d.b64_json ? [`data:image/png;base64,${d.b64_json}`] : []);
  if (!images.length) throw Error("upstream empty result");
  return images;
}

// SPEED-B: upstream SSE streaming. Yields text deltas; final event
// carries usage when upstream sends it (stream_options.include_usage).
export async function* evaChatStream(modelId: string, messages: { role: string; content: string }[]) {
  const m = evaLlmModel(modelId);
  if (!m) throw Error("model");
  if (!evaLlmRealEnabled() || !evaLlmBaseUrl()) throw Error("disabled");
  const res = await fetch(`${evaLlmBaseUrl()}/chat/completions`, {
    method: "POST", redirect: "manual",
    headers: { Authorization: `Bearer ${process.env.EVA_LLM_API_KEY!.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: m.upstream, messages, stream: true, stream_options: { include_usage: true }, max_tokens: 1000 }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok || !res.body) throw Error(`upstream ${res.status}`);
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
        if (j.error || (choice?.finish_reason && choice.finish_reason !== "stop"))
          throw Error("stream_error");
        const delta = choice?.delta?.content;
        if (typeof delta === "string" && delta) yield { delta };
        if (j.usage) yield { usage: j.usage };
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
