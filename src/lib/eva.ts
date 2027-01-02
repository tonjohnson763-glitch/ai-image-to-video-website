import { upstreamHttpError } from "./upstream-error";
import { referenceError } from "./video-references.ts";
import { firstLastFrameError } from "./first-last-frame.ts";
// EVA API (api.eveapis.com) adapter — Jordan's key is in the
// "视频按秒" group (54 models, see eva-catalog.ts). Real calls OFF by
// default, mirroring the XuanShu gates:
// - EVA_ENABLED=true AND EVA_ADMISSION=open AND EVA_API_KEY present AND
//   EVA_BUDGET_FEN>0 AND EVA_MAX_REQUESTS>0 (key alone never enables).
// - EVA_BASE_URL optional; if set must be exactly
//   https://api.eveapis.com/v1 (Bearer key / first frame never sent to
//   a config-redirected host). Redirects never followed with the key.
// - EVA_MOCK=1 offline mock, honoured only under NODE_ENV=test.
// - Result download: exact-host allowlist (EVA_DOWNLOAD_HOSTS replaces
//   default api.eveapis.com/eveapis.com; malformed entries invalidate).
// EVA results expire in ~24h upstream: transfer to own storage promptly
// (existing pipeline does this) once opened. Official interface
// (eveapis.com docs, verified 2026-12-28): POST /v1/videos,
// GET /v1/videos/{task_id}; fields prompt/seconds/resolution("720p")/
// aspect_ratio/first_frame_image (public URL), Seedance line-V aliases
// content[]/duration/ratio. NOT /v1/video/generations (that was wrong:
// domain right, path wrong).
import { EVA_CATALOG, type EvaModel } from "./eva-catalog";
import { quoteFromCostMicro, yuanToMicro, type MoneyQuote } from "./money.ts";
export type { MoneyQuote };
export { EVA_CATALOG, type EvaModel };
export const EVA_ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4", "adaptive"];
export function evaModel(id?: string | null): EvaModel | null {
  return EVA_CATALOG.find((m) => m.id === id || m.upstream === id) ?? null;
}
export function isEvaModel(id?: string | null) {
  return typeof id === "string" && id.startsWith("eva-") && evaModel(id) !== null;
}
// EVA-VERIFY-01 (GPT 2026-12-28): only protocol-verified models may take
// real paid submits. muse-video-2 verified against EVA public pricing
// (groups default+视频按秒, ¥0.08/s, 720P 5s = ¥0.40, sale 7.2 credits)
// and the official /v1/videos minimal body. Everything else stays
// listed but server-rejected before ordering (no charge) until verified.
// MiniMax H3: both early real submits were rejected HTTP 400
// "Unsupported H3 parameters", but the family is not paused.
// Jordan 2026-12-28 risk-confirmed: all catalog models open.
export const EVA_VERIFIED_VIDEO_MODELS = new Set(EVA_CATALOG.map((m) => m.id));
// Spec-level whitelist (GPT first-success review): a model is verified
// only for the exact spec that really succeeded (Muse2 720P/9:16/5s,
// 2026-12-28, EVA actual ¥0.40). Other specs -> 503, no charge.
// Test candidates: exact spec for one controlled real test each;
// they stay blocked until their eva_test_limits row is enabled in D1
// (migration 0025 seeds them enabled=0, max 1 request).
export interface EvaVerifiedSpec { resolution: string; aspect: string; duration: number }
export const EVA_VERIFIED_VIDEO_SPECS: Record<string, EvaVerifiedSpec> = {
  "eva-muse-video-2": { resolution: "720P", aspect: "9:16", duration: 5 },
};
// Jordan 2026-12-28: test these four classes first (Muse variants
// deferred). Verified in EVA public pricing 2026-12-28: SD2.5/SD2.6
// 官转 line P groups [视频按次,default] (our per-request key hits),
// HappyWan/Kling4.5 groups [视频按秒,default] (per-second key hits).
export const EVA_TEST_VIDEO_SPECS: Record<string, EvaVerifiedSpec> = {
  "eva-req-seedance-2-5-request-line-p": { resolution: "720P", aspect: "9:16", duration: 5 },
  "eva-req-seedance-2-6-request-line-p": { resolution: "720P", aspect: "9:16", duration: 5 },
  "eva-happywan": { resolution: "480P", aspect: "9:16", duration: 4 },
  "eva-seedance-2-6-flash-second-line-v": { resolution: "480P", aspect: "9:16", duration: 4 },
  "eva-kling-4-5-preview-a": { resolution: "480P", aspect: "9:16", duration: 3 },
  "eva-seedance-2-6-second-line-v": { resolution: "720P", aspect: "9:16", duration: 5 },
};
export function evaVideoVerified(id?: string | null): boolean {
  return Boolean(id && (evaModel(id) || evaRequestModel(id) || evaTokenModel(id)));
}
export function evaVideoSpecVerified(id: string, resolution: string, duration: number, aspect: string): boolean {
  return evaTokenModel(id) ? evaTokenSpecOk(id, resolution, duration, aspect)
    : evaRequestModel(id) ? evaRequestSpecOk(id, resolution, duration, aspect) : evaSpecOk(id, resolution, duration, aspect);
}
export function evaVideoTestSpec(id: string, resolution: string, duration: number, aspect: string): boolean {
  return evaVideoSpecVerified(id, resolution, duration, aspect);
}
// 2026-12-30: EVA removed these upstream IDs from its catalog
// (kling-4.5-preview-A, seedance-2-0-mini-second-special). Keep the
// entries, mark paused: submit returns 503 without charge. Do not
// delete or auto-swap IDs; restore only after EVA confirms.
const EVA_UPSTREAM_REMOVED = new Set([
  "eva-kling-4-5-preview-a",
  "eva-seedance-2-0-mini-second-special",
  // 2026-12-31: EVA catalog removed magi-2; real test 503
  // model_not_found, frozen credits refunded. o-magi-2 (per-request)
  // remains in EVA catalog, not paused.
  "eva-magi-2",
]);
export function evaUpstreamUnavailable(id?: string | null): boolean {
  return Boolean(id && EVA_UPSTREAM_REMOVED.has(id));
}
// Sale pricing: 1.8x purchase cost, 1 yuan = 10 credits.
// Wan 3.0 两条（GPT V2.0）：每秒单价先四舍五入到 0.1 积分再乘
// 秒数（参考视频入口未开放，只计输出秒；参考图不收费）。成本与
// 预留仍按实际进货价计算，不从取整后积分反推。
const WAN3_PER_SECOND_ROUNDED = new Set(["eva-wan3-0-video", "eva-wan3-0-video-prime"]);
export function evaQuote(m: EvaModel, resolution: string, duration: number): MoneyQuote | null {
  const rate = m.rates[resolution];
  if (rate === undefined) return null;
  const q = quoteFromCostMicro(yuanToMicro(rate) * duration);
  if (!WAN3_PER_SECOND_ROUNDED.has(m.id)) return q;
  const unitTenths = Math.round(rate * 180);
  const creditsTenths = Math.max(1, unitTenths * duration);
  return { ...q, creditsTenths, credits: creditsTenths / 10 };
}
export function evaCreditsPerSecond(m: EvaModel, resolution: string): number | null {
  const q = evaQuote(m, resolution, 1);
  return q ? q.credits : null;
}
export function evaQuoteCredits(m: EvaModel, resolution: string, duration: number): number | null {
  return evaQuote(m, resolution, duration)?.credits ?? null;
}
export function evaDefaultResolution(m: EvaModel): string {
  return "720P" in m.rates ? "720P" : Object.keys(m.rates)[0];
}
const EVA_BASE_URLS = ["https://api.eveapis.com/v1"];
export function evaBaseUrl(): string | null {
  const raw = (process.env.EVA_BASE_URL || EVA_BASE_URLS[0]).trim().replace(/\/+$/, "");
  return EVA_BASE_URLS.includes(raw) ? raw : null;
}
export function evaMockEnabled() {
  return process.env.NODE_ENV === "test" && process.env.EVA_MOCK === "1";
}
export function evaKeyConfigured() { return Boolean(process.env.EVA_API_KEY?.trim()); }
export function evaAdmissionOpen() { return process.env.EVA_ADMISSION === "open"; }
export function evaBudgetFen() {
  const n = Number(process.env.EVA_BUDGET_FEN || 0);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
export function evaMaxRequests() {
  const n = Number(process.env.EVA_MAX_REQUESTS || 0);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
export function evaTransportEnabled() {
  return process.env.EVA_ENABLED === "true" && evaKeyConfigured() && evaBaseUrl() !== null;
}
export function evaRealEnabled() {
  return evaTransportEnabled() && evaAdmissionOpen()
    && evaBudgetFen() > 0 && evaMaxRequests() > 0;
}
export function evaUnavailable(): string | null {
  if (evaMockEnabled() || evaRealEnabled()) return null;
  if (process.env.EVA_ENABLED !== "true") return "MODEL_DISABLED";
  if (!evaKeyConfigured()) return "MODEL_NOT_CONFIGURED";
  return "MODEL_UNAVAILABLE";
}
// wan_jobs DB constraints (0019): resolution set + duration 2-60. Catalog
// specs outside these (360P, 1s) must be rejected before any freeze.
export const DB_RESOLUTIONS = ["480P", "720P", "1080P", "2K", "4K"];
export const dbSpecOk = (resolution: string, duration: number) =>
  DB_RESOLUTIONS.includes(resolution) && Number.isSafeInteger(duration) && duration >= 2 && duration <= 60;
export function evaSpecOk(id: string, resolution: string, duration: number, aspect: string): boolean {
  const m = evaModel(id);
  return Boolean(m && dbSpecOk(resolution, duration) && resolution in m.rates
    && Number.isSafeInteger(duration)
    && duration >= m.minDuration && duration <= m.maxDurationSec
    && EVA_ASPECTS.includes(aspect));
}
function isPublicHostname(host: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)
    && host !== "localhost" && !host.endsWith(".local")
    && !host.endsWith(".invalid") && !/^\d+\.\d+\.\d+\.\d+$/.test(host);
}
export function evaDownloadUrl(raw: string): URL {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  const configured = (process.env.EVA_DOWNLOAD_HOSTS || "")
    .split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (configured.some((h) => !isPublicHostname(h))) throw Error("host");
  const allow = configured.length > 0 ? configured : ["api.eveapis.com", "eveapis.com", "www.eveapis.com"];
  if (url.protocol !== "https:" || url.username || url.password || url.port
    || !isPublicHostname(host) || !allow.includes(host)) throw Error("host");
  return url;
}

// Official EVA video body: prompt/seconds/aspect_ratio for most lines,
// content[]/duration/ratio aliases for Seedance line-V; resolution
// lowercase p ("720p", 4K kept). First frame as public URL when the
// caller supplies one, else data URI fallback.
// MiniMax H3 lines strictly validate parameters: sending alias fields
// (content[] + first_frame_image, seconds + duration, aspect_ratio +
// ratio) was rejected 2026-12-28 with HTTP 400 "Unsupported H3
// parameters. Submit one video at a time". H3 gets only the official
// minimal body with a single reference_images entry.
export function evaVideoBody(input: { prompt: string; imageBase64: string;
  imageMime: string; imageUrl?: string; lastImageBase64?: string;
  lastImageMime?: string; lastImageUrl?: string; resolution: string;
  duration: number; aspect?: string; extraImageUrls?: readonly string[] }, upstream: string) {
  const image = input.imageUrl
    || `data:${input.imageMime || "image/png"};base64,${input.imageBase64}`;
  const aspect = input.aspect ?? "9:16";
  const resolution = input.resolution.replace(/P$/, "p");
  // One synonym only, one reference-material style only (official docs:
  // same request uses a single reference field format). Fixed-duration
  // lines (Veo) must not receive `seconds`.
  const body: Record<string, unknown> = {
    model: upstream, prompt: input.prompt,
    resolution, aspect_ratio: aspect,
    reference_images: [image],
  };
  // Family minimal-body rules (EVA pricing descriptions 2026-12-28):
  // Seedance 官转 line P: first-frame aspect only "auto".
  // Kling 4.5: first_frame field, omit ratio/aspect with an image.
  if (/^seedance-2-[56]-request-line-p$/.test(upstream)) body.aspect_ratio = "auto";
  // Official docs: line L uses reference_assets[] (single material
  // style); lines S/J/V take first_frame_image for first-frame input.
  if (/-line-l(-draft)?$/.test(upstream)) {
    delete body.reference_images;
    body.reference_assets = [{ media_type: "image", url: image, role: "reference" }];
  } else if (/-line-(s|j|v|js)$/.test(upstream)) {
    delete body.reference_images;
    body.first_frame_image = image;
  }
  if (/^kling-4\.5/.test(upstream)) {
    delete body.aspect_ratio; delete body.reference_images;
    body.first_frame = image;
  }
  if (!/^veo/i.test(upstream)) body.seconds = input.duration;
  // Offline assembly only until route-specific fields and charges are verified.
  if (input.extraImageUrls?.length) {
    const urls = [image, ...input.extraImageUrls];
    const error = referenceError(upstream, urls.length, Boolean(input.lastImageBase64 || input.lastImageUrl));
    if (error) throw Error(error);
    delete body.first_frame;
    delete body.first_frame_image;
    if (body.reference_assets) {
      body.reference_assets = urls.map(url => ({ media_type: "image", url, role: "reference" }));
    } else {
      body.reference_images = urls;
    }
  }
  // 真首尾帧：双图走 first_frame/last_frame 公网 URL，与参考素材
  // 互斥（上游规则），故移除一切参考图字段只留双帧。
  const last = input.lastImageUrl
    || (input.lastImageBase64
      ? `data:${input.lastImageMime || "image/png"};base64,${input.lastImageBase64}`
      : null);
  if (last) {
    delete body.reference_images; delete body.reference_assets;
    delete body.first_frame_image;
    body.first_frame = image;
    body.last_frame = last;
    if (/^kling-4\.5/.test(upstream)) delete body.aspect_ratio;
  }
  return body;
}
export type EvaSubmitInput = { modelId: string; imageBase64: string;
  imageMime: string; imageUrl?: string; lastImageBase64?: string;
  lastImageMime?: string; lastImageUrl?: string; idempotencyKey?: string;
  prompt: string; resolution: string; duration: number; aspect?: string };
const mockVideo = new TextEncoder().encode("0000ftypisom");
async function downloadEvaContent(videoUrl: string, keyName: "EVA_API_KEY" | "EVA_REQUEST_API_KEY" | "EVA_GUANZHUAN_API_KEY"): Promise<Uint8Array> {
  if (evaMockEnabled()) {
    if (videoUrl !== "mock://eva/video.mp4") throw Error("host");
    return mockVideo;
  }
  const key = keyName === "EVA_GUANZHUAN_API_KEY" ? evaTokenKey() : process.env[keyName]?.trim();
  if (!key) throw Error(`missing ${keyName}`);
  if (keyName === "EVA_API_KEY" && !evaTransportEnabled()) throw Error("disabled");
  const url = evaDownloadUrl(videoUrl);
  const isContent = url.hostname === "api.eveapis.com"
    && /^\/v1\/videos\/[^/]+\/content$/.test(url.pathname);
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60000),
    ...(isContent ? { headers: { Authorization: `Bearer ${key}` } } : {}) });
  if (res.status === 401 || res.status === 403 || res.status === 410) throw Error("expired");
  if (res.status >= 300 && res.status < 400) throw Error("redirect");
  const size = Number(res.headers.get("content-length"));
  if (res.status !== 200 || res.redirected || !res.body
    || !Number.isSafeInteger(size) || size < 12 || size > 32 * 1024 * 1024
    || !/^video\/mp4(?:;|$)/i.test(res.headers.get("content-type") ?? ""))
    throw Error("transfer");
  const reader = res.body.getReader(), bytes = new Uint8Array(size);
  let n = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > size) { await reader.cancel(); throw Error("oversize"); }
    bytes.set(value, n); n += value.length;
  }
  if (n !== size || String.fromCharCode(...bytes.subarray(4, 8)) !== "ftyp")
    throw Error("invalid mp4");
  return bytes;
}
export const evaAdapter = {
  async submit(input: EvaSubmitInput): Promise<string> {
    const m = evaModel(input.modelId);
    if (!m || !evaSpecOk(m.id, input.resolution, input.duration, input.aspect ?? "9:16"))
      throw Error("invalid spec");
    if (!input.imageBase64 || !input.prompt) throw Error("invalid input");
    if (firstLastFrameError(m.upstream, Boolean(input.imageBase64), Boolean(input.lastImageBase64 || input.lastImageUrl))) throw Error("invalid first/last frame");
    if (evaMockEnabled()) return "mock-eva-" + crypto.randomUUID();
    if (!evaRealEnabled()) throw Error("disabled");
    const res = await fetch(`${evaBaseUrl()}/videos`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.EVA_API_KEY!.trim()}`,
        "Content-Type": "application/json",
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}) },
      body: JSON.stringify(evaVideoBody(input, m.upstream)),
      redirect: "manual", signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw await upstreamHttpError("submit", res);
    const data = (await res.json()) as Record<string, unknown>;
    const id = data.task_id ?? data.id;
    if (typeof id !== "string" || !id) throw Error(`submit_no_id:keys=${Object.keys(data).slice(0, 12).join(",")}`);
    return id;
  },
  async query(providerId: string) {
    if (evaMockEnabled()) {
      if (!providerId.startsWith("mock-eva-")) return { status: "unknown" as const };
      return { status: "completed" as const, videoUrl: "mock://eva/video.mp4" };
    }
    if (!evaTransportEnabled()) throw Error("disabled");
    const res = await fetch(`${evaBaseUrl()}/videos/${encodeURIComponent(providerId)}`, {
      headers: { Authorization: `Bearer ${process.env.EVA_API_KEY!.trim()}` },
      redirect: "manual", signal: AbortSignal.timeout(60000),
    });
    if (res.status === 404) return { status: "unknown" as const };
    if (!res.ok) throw await upstreamHttpError("query", res);
    const data = (await res.json()) as Record<string, unknown>;
    const status = String(data.status ?? "").toLowerCase();
    if (["queued", "pending", "processing", "running", "in_progress"].includes(status))
      return { status: "processing" as const };
    if (["failed", "error", "cancelled", "canceled"].includes(status))
      return { status: "failed" as const };
    if (["completed", "succeeded", "success"].includes(status)) {
      const list = Array.isArray(data.data) ? data.data : [];
      const first = (list[0] ?? {}) as Record<string, unknown>;
      void first;
      // Official gateway download: GET /v1/videos/{task_id}/content
      // (24h retention), transferred to own B2 before settlement.
      // Never trust/persist a direct CDN url from the query response.
      return { status: "completed" as const,
        videoUrl: `${evaBaseUrl()}/videos/${encodeURIComponent(providerId)}/content` };
    }
    return { status: "unknown" as const };
  },
  async download(videoUrl: string): Promise<Uint8Array> {
    return downloadEvaContent(videoUrl, "EVA_API_KEY");
  },
};

// ---- EVA 视频按次渠道 (EVA-04) ----
// Independent key EVA_REQUEST_API_KEY (Jordan fills, "视频按次" group),
// independent switches, all default OFF; key alone never enables and
// the per-second / per-request channels never auto-switch.
import { EVA_REQUEST_CATALOG, type EvaRequestModel } from "./eva-request-catalog";
export { EVA_REQUEST_CATALOG, type EvaRequestModel };
export function evaRequestModel(id?: string | null): EvaRequestModel | null {
  return EVA_REQUEST_CATALOG.find((m) => m.id === id || m.upstream === id) ?? null;
}
export function isEvaRequestModel(id?: string | null) {
  return typeof id === "string" && id.startsWith("eva-req-") && evaRequestModel(id) !== null;
}
// MiniMax H3 per-request lines (h3-*) rejected both real submits
// 2026-12-28 (08:22 alias body, 08:31 minimal official body) with
// HTTP 400 "Unsupported H3 parameters" via the 视频按次 key, while
// EVA's route page for h3-reference binds the default group. The H3
// family is NOT paused as a whole (Jordan 2026-12-28: all catalog
// models open); only per-model `unavailable` entries below are
// server-rejected before ordering, no charge. 2026-12-30 patrol: 7
// h3 per-request upstream IDs vanished from the EVA catalog; pending
// official/real-test confirmation they stay open with a UI warning
// (see H3_CATALOG_MISSING_IDS in model-limits.ts).
// 2026-12-29巡检：5个按次上游ID已从EVA pricing消失（seedance-2-6-flash-ac、
// seedance-2-5-special-ac、seedance-2-6-flash-limited-ac、happywan-special-ac、
// seedance-2-6-special-ac），目录保留条目标unavailable，服务端拒单不扣费，
// 待EVA确认改名/下线后恢复或更新ID。
export function evaRequestUpstreamUnavailable(id?: string | null): boolean {
  return evaRequestModel(id)?.unavailable === true;
}
// Sale credits per request: cost ¥ x1.8, 1 yuan = 10 credits,
// ceil to 0.1 credit, min 0.1.
export function evaRequestQuote(m: EvaRequestModel, resolution: string): MoneyQuote | null {
  const price = m.prices[resolution];
  return price === undefined ? null : quoteFromCostMicro(yuanToMicro(price));
}
export function evaRequestQuoteCredits(m: EvaRequestModel, resolution: string): number | null {
  return evaRequestQuote(m, resolution)?.credits ?? null;
}
export function evaRequestDefaultResolution(m: EvaRequestModel): string {
  return "720P" in m.prices ? "720P" : Object.keys(m.prices)[0];
}
export function evaRequestKeyConfigured() { return Boolean(process.env.EVA_REQUEST_API_KEY?.trim()); }
export function evaRequestRealEnabled() {
  const budget = Number(process.env.EVA_REQUEST_BUDGET_FEN || 0);
  const max = Number(process.env.EVA_REQUEST_MAX_REQUESTS || 0);
  return process.env.EVA_REQUEST_ENABLED === "true"
    && process.env.EVA_REQUEST_ADMISSION === "open"
    && evaRequestKeyConfigured() && evaBaseUrl() !== null
    && Number.isSafeInteger(budget) && budget > 0
    && Number.isSafeInteger(max) && max > 0;
}
export function evaRequestUnavailable(): string | null {
  if (evaMockEnabled() || evaRequestRealEnabled()) return null;
  if (process.env.EVA_REQUEST_ENABLED !== "true") return "MODEL_REQUEST_DISABLED";
  if (!evaRequestKeyConfigured()) return "MODEL_REQUEST_NOT_CONFIGURED";
  return "MODEL_REQUEST_UNAVAILABLE";
}
export function evaRequestSpecOk(id: string, resolution: string, duration: number, aspect: string): boolean {
  const m = evaRequestModel(id);
  return Boolean(m && dbSpecOk(resolution, duration) && resolution in m.prices
    && Number.isSafeInteger(duration)
    && duration >= m.minDuration && duration <= m.maxDurationSec
    && EVA_ASPECTS.includes(aspect));
}
export const evaRequestAdapter = {
  async submit(input: EvaSubmitInput): Promise<string> {
    const m = evaRequestModel(input.modelId);
    if (!m || !evaRequestSpecOk(m.id, input.resolution, input.duration, input.aspect ?? "9:16"))
      throw Error("invalid spec");
    if (!input.imageBase64 || !input.prompt) throw Error("invalid input");
    if (firstLastFrameError(m.upstream, Boolean(input.imageBase64), Boolean(input.lastImageBase64 || input.lastImageUrl))) throw Error("invalid first/last frame");
    if (evaMockEnabled()) return "mock-eva-req-" + crypto.randomUUID();
    if (!evaRequestRealEnabled()) throw Error("disabled");
    const res = await fetch(`${evaBaseUrl()}/videos`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.EVA_REQUEST_API_KEY!.trim()}`,
        "Content-Type": "application/json",
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}) },
      body: JSON.stringify(evaVideoBody(input, m.upstream)),
      redirect: "manual", signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw await upstreamHttpError("submit", res);
    const data = (await res.json()) as Record<string, unknown>;
    const id = data.task_id ?? data.id;
    if (typeof id !== "string" || !id) throw Error(`submit_no_id:keys=${Object.keys(data).slice(0, 12).join(",")}`);
    return id;
  },
  async query(providerId: string) {
    if (evaMockEnabled()) {
      if (!providerId.startsWith("mock-eva-req-")) return { status: "unknown" as const };
      return { status: "completed" as const, videoUrl: "mock://eva/video.mp4" };
    }
    if (!evaRequestKeyConfigured() || !evaBaseUrl()) throw Error("disabled");
    const res = await fetch(`${evaBaseUrl()}/videos/${encodeURIComponent(providerId)}`, {
      headers: { Authorization: `Bearer ${process.env.EVA_REQUEST_API_KEY!.trim()}` },
      redirect: "manual", signal: AbortSignal.timeout(60000),
    });
    if (res.status === 404) return { status: "unknown" as const };
    if (!res.ok) throw await upstreamHttpError("query", res);
    const data = (await res.json()) as Record<string, unknown>;
    const status = String(data.status ?? "").toLowerCase();
    if (["queued", "pending", "processing", "running", "in_progress"].includes(status))
      return { status: "processing" as const };
    if (["failed", "error", "cancelled", "canceled"].includes(status))
      return { status: "failed" as const };
    if (["completed", "succeeded", "success"].includes(status)) {
      const list = Array.isArray(data.data) ? data.data : [];
      const first = (list[0] ?? {}) as Record<string, unknown>;
      void first;
      // Official gateway download: GET /v1/videos/{task_id}/content
      // (24h retention), transferred to own B2 before settlement.
      // Never trust/persist a direct CDN url from the query response.
      return { status: "completed" as const,
        videoUrl: `${evaBaseUrl()}/videos/${encodeURIComponent(providerId)}/content` };
    }
    return { status: "unknown" as const };
  },
  async download(videoUrl: string): Promise<Uint8Array> {
    return downloadEvaContent(videoUrl, "EVA_REQUEST_API_KEY");
  },
};

// ---- EVA 官转按 Token 计费渠道 (2027-01-02) ----
// 密钥 EVA_GUANZHUAN_API_KEY 优先，缺省回退 EVA_API_KEY；开关沿用
// EVA_ENABLED/EVA_ADMISSION/预算/次数。报价=预估 tokens×无参考视频
// 费率（本站不开放参考视频）；预冻结=预估积分×1.2 向上取 0.1；
// 完成时按上游 usage tokens 实际结算退差（封顶预冻结额），拿不到
// usage 按预估结算并记录（wan_jobs.billed_credits/actual_tokens）。
import { EVA_TOKEN_CATALOG, TOKEN_TOKENS_PER_SECOND, type EvaTokenModel } from "./eva-token-catalog.ts";
export { EVA_TOKEN_CATALOG, TOKEN_TOKENS_PER_SECOND, type EvaTokenModel };
export function evaTokenModel(id?: string | null): EvaTokenModel | null {
  return EVA_TOKEN_CATALOG.find((m) => m.id === id || m.upstream === id) ?? null;
}
export function isEvaTokenModel(id?: string | null) {
  return typeof id === "string" && id.startsWith("eva-token-") && evaTokenModel(id) !== null;
}
export function evaTokenSpecOk(id: string, resolution: string, duration: number, aspect: string): boolean {
  const m = evaTokenModel(id);
  return Boolean(m && dbSpecOk(resolution, duration) && resolution in m.tokenRates
    && Number.isSafeInteger(duration)
    && duration >= m.minDuration && duration <= m.maxDurationSec
    && EVA_ASPECTS.includes(aspect));
}
export function evaTokenEstimatedTokens(resolution: string, duration: number): number | null {
  const tps = TOKEN_TOKENS_PER_SECOND[resolution];
  return tps ? tps * duration : null;
}
// costMicro = tokens × ¥/百万tokens（微元，整数化取整）。
function tokenQuoteFromTokens(m: EvaTokenModel, resolution: string, tokens: number): MoneyQuote | null {
  const rate = m.tokenRates[resolution];
  if (!rate || !Number.isSafeInteger(tokens) || tokens <= 0) return null;
  return quoteFromCostMicro(Math.round(tokens * rate.noRef));
}
export interface EvaTokenQuote extends MoneyQuote {
  estimatedTokens: number; freezeCreditsTenths: number; freezeCredits: number;
}
export function evaTokenQuote(m: EvaTokenModel, resolution: string, duration: number): EvaTokenQuote | null {
  const estimatedTokens = evaTokenEstimatedTokens(resolution, duration);
  if (!estimatedTokens) return null;
  const q = tokenQuoteFromTokens(m, resolution, estimatedTokens);
  if (!q) return null;
  const freezeCreditsTenths = Math.ceil(q.creditsTenths * 12 / 10);
  return { ...q, estimatedTokens, freezeCreditsTenths, freezeCredits: freezeCreditsTenths / 10 };
}
// 实际结算：有 usage 按实际 tokens 计（封顶预冻结），无 usage 按预估。
export function evaTokenSettle(m: EvaTokenModel, resolution: string, duration: number,
  actualTokens: number | null): { billedCredits: number; billedTenths: number; actualTokens: number | null; estimated: boolean } | null {
  const quote = evaTokenQuote(m, resolution, duration);
  if (!quote) return null;
  if (actualTokens === null || !Number.isSafeInteger(actualTokens) || actualTokens <= 0)
    return { billedCredits: quote.credits, billedTenths: quote.creditsTenths, actualTokens: null, estimated: true };
  const actual = tokenQuoteFromTokens(m, resolution, actualTokens);
  if (!actual) return null;
  const billedTenths = Math.min(actual.creditsTenths, quote.freezeCreditsTenths);
  return { billedCredits: billedTenths / 10, billedTenths, actualTokens, estimated: false };
}
// 上游 usage tokens 解析：兼容 usage.total_tokens 等常见字段位置。
export function extractUsageTokens(data: Record<string, unknown>): number | null {
  const pick = (v: unknown): number | null =>
    typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  const first = (Array.isArray(data.data) ? (data.data[0] ?? {}) : {}) as Record<string, unknown>;
  const firstUsage = (first.usage ?? {}) as Record<string, unknown>;
  for (const v of [usage.total_tokens, usage.tokens, usage.completion_tokens, usage.output_tokens,
    data.total_tokens, data.tokens, data.usage_tokens,
    firstUsage.total_tokens, firstUsage.tokens, first.total_tokens, first.tokens]) {
    const n = pick(v);
    if (n) return n;
  }
  return null;
}
export function evaTokenKey(): string | null {
  return process.env.EVA_GUANZHUAN_API_KEY?.trim() || process.env.EVA_API_KEY?.trim() || null;
}
export function evaTokenRealEnabled() {
  return process.env.EVA_ENABLED === "true" && evaAdmissionOpen()
    && Boolean(evaTokenKey()) && evaBaseUrl() !== null
    && evaBudgetFen() > 0 && evaMaxRequests() > 0;
}
export function evaTokenUnavailable(): string | null {
  if (evaMockEnabled() || evaTokenRealEnabled()) return null;
  if (process.env.EVA_ENABLED !== "true") return "MODEL_DISABLED";
  if (!evaTokenKey()) return "MODEL_NOT_CONFIGURED";
  return "MODEL_UNAVAILABLE";
}
export const evaTokenAdapter = {
  async submit(input: EvaSubmitInput): Promise<string> {
    const m = evaTokenModel(input.modelId);
    if (!m || !evaTokenSpecOk(m.id, input.resolution, input.duration, input.aspect ?? "9:16"))
      throw Error("invalid spec");
    if (!input.imageBase64 || !input.prompt) throw Error("invalid input");
    if (firstLastFrameError(m.upstream, Boolean(input.imageBase64), Boolean(input.lastImageBase64 || input.lastImageUrl))) throw Error("invalid first/last frame");
    if (evaMockEnabled()) return "mock-eva-token-" + crypto.randomUUID();
    if (!evaTokenRealEnabled()) throw Error("disabled");
    const res = await fetch(`${evaBaseUrl()}/videos`, {
      method: "POST",
      headers: { Authorization: `Bearer ${evaTokenKey()}`,
        "Content-Type": "application/json",
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}) },
      body: JSON.stringify(evaVideoBody(input, m.upstream)),
      redirect: "manual", signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw await upstreamHttpError("submit", res);
    const data = (await res.json()) as Record<string, unknown>;
    const id = data.task_id ?? data.id;
    if (typeof id !== "string" || !id) throw Error(`submit_no_id:keys=${Object.keys(data).slice(0, 12).join(",")}`);
    return id;
  },
  async query(providerId: string) {
    if (evaMockEnabled()) {
      if (!providerId.startsWith("mock-eva-token-")) return { status: "unknown" as const };
      return { status: "completed" as const, videoUrl: "mock://eva/video.mp4", usageTokens: null };
    }
    if (!evaTokenKey() || !evaBaseUrl()) throw Error("disabled");
    const res = await fetch(`${evaBaseUrl()}/videos/${encodeURIComponent(providerId)}`, {
      headers: { Authorization: `Bearer ${evaTokenKey()}` },
      redirect: "manual", signal: AbortSignal.timeout(60000),
    });
    if (res.status === 404) return { status: "unknown" as const };
    if (!res.ok) throw await upstreamHttpError("query", res);
    const data = (await res.json()) as Record<string, unknown>;
    const status = String(data.status ?? "").toLowerCase();
    if (["queued", "pending", "processing", "running", "in_progress"].includes(status))
      return { status: "processing" as const };
    if (["failed", "error", "cancelled", "canceled"].includes(status))
      return { status: "failed" as const };
    if (["completed", "succeeded", "success"].includes(status)) {
      return { status: "completed" as const,
        videoUrl: `${evaBaseUrl()}/videos/${encodeURIComponent(providerId)}/content`,
        usageTokens: extractUsageTokens(data) };
    }
    return { status: "unknown" as const };
  },
  async download(videoUrl: string): Promise<Uint8Array> {
    return downloadEvaContent(videoUrl, "EVA_GUANZHUAN_API_KEY");
  },
};
