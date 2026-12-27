// 玄枢 (XPIVOT) Seedance adapter — real transport implemented per the
// platform's New API documentation (docs.newapi.pro), prices in RMB as
// confirmed by Jordan. Real calls stay OFF by default:
// - XPIVOT_ENABLED must be exactly "true" AND XPIVOT_ADMISSION exactly
//   "open" AND XPIVOT_API_KEY present (key alone never enables).
// - XPIVOT_BASE_URL optional; if set it must be exactly
//   https://www.xpivot.top/v1 or https://xpivot.top/v1 (S-1 P0: the
//   Bearer key and first-frame image must never be sent to a
//   config-redirected host/port/path; anything else disables transport).
// - XPIVOT_MOCK=1 offline mock, honoured only under NODE_ENV=test.
// - XPIVOT_DOWNLOAD_HOSTS optional comma-separated exact hostnames for
//   result video hosts; default is only www.xpivot.top / xpivot.top (no
//   broad wildcards such as *.aliyuncs.com). Setting it replaces the
//   default, but every entry must be a bare public hostname — wildcards,
//   schemes, ports, paths or IP literals make the whole config invalid
//   and downloads are rejected. Private / loopback / IP-literal hosts
//   and non-standard ports always rejected, redirects never followed.
import { upstreamHttpError } from "./upstream-error";
export const XPIVOT_MODEL_ID = "xpivot-seedance-480";
export const XPIVOT_MINI_MODEL_ID = "xpivot-seedance-mini-480";
export const XPIVOT25_480_MODEL_ID = "xpivot-seedance25-480";
export const XPIVOT25_720_MODEL_ID = "xpivot-seedance25-720";
export const XPIVOT25_1080_MODEL_ID = "xpivot-seedance25-1080";
export const XPIVOT25_2K_MODEL_ID = "xpivot-seedance25-2k";
export const XPIVOT25_4K_MODEL_ID = "xpivot-seedance25-4k";
export const XPIVOT_MODELS = {
  [XPIVOT_MINI_MODEL_ID]: {
    modelId: XPIVOT_MINI_MODEL_ID,
    priceModel: "xpivot-seedance-mini",
    upstreamModelId: "seedance2.0-mini-sx-480p",
    resolution: "480P", credits: 75, billingType: "per_second", unitCostUsdCents: 0,
    rateFenPerSecond: 6, // ¥0.06/s
    estimatedModelCostFen: 30, // ¥0.30 per 5s
    reservedCostFen: 36, // +20% overhead
  },
  [XPIVOT_MODEL_ID]: {
    modelId: XPIVOT_MODEL_ID,
    priceModel: "xpivot-seedance",
    upstreamModelId: "seedance2.0-sx-480p",
    resolution: "480P", credits: 75, billingType: "per_second", unitCostUsdCents: 0,
    rateFenPerSecond: 12, // ¥0.12/s
    estimatedModelCostFen: 60, // ¥0.60 per 5s
    reservedCostFen: 72, // +20% overhead
  },
  // Seedance 2.5 per-request. Jordan confirmed 2026-12-27: ¥20 bought
  // 20 platform USD quota, so 1 platform USD = ¥1 (fx 1, migration 0015).
  // 720P official-transfer: ¥5/request, +20% reserve ¥6, sale 90 credits (GPT repriced 2026-12-27, ¥9).
  // 480P is NOT in the official-transfer group (paused, stays closed;
  // its legacy 7.5-FX figures remain only as a disabled placeholder).
  // Initial state: price rows enabled=0, independent XPIVOT25 switches
  // off, budget 0, max requests 0 — no real call possible by default.
  [XPIVOT25_480_MODEL_ID]: {
    modelId: XPIVOT25_480_MODEL_ID,
    priceModel: "xpivot-seedance25-480",
    upstreamModelId: "seedance-2.5-480p",
    resolution: "480P", credits: 450, billingType: "per_request", unitCostUsdCents: 250,
    rateFenPerSecond: 0,
    estimatedModelCostFen: 1875,
    reservedCostFen: 2250,
  },
  [XPIVOT25_720_MODEL_ID]: {
    modelId: XPIVOT25_720_MODEL_ID,
    priceModel: "xpivot-seedance25-720",
    upstreamModelId: "seedance-2.5-720p",
    resolution: "720P", credits: 90, billingType: "per_request", unitCostUsdCents: 500,
    rateFenPerSecond: 0,
    estimatedModelCostFen: 500,
    reservedCostFen: 600,
  },
  // Official-transfer tiers verified 2026-12-27 (group description):
  // 1080P ¥7, 2K ¥8, 4K ¥10 per request. Sale at same 1.8x ratio as
  // 720P (¥5->90 credits): 126/144/180 credits, reserve +20%.
  // All enabled=0 / switches off; upstream ids follow the 720P pattern
  // and must be re-verified before any tier is opened.
  [XPIVOT25_1080_MODEL_ID]: {
    modelId: XPIVOT25_1080_MODEL_ID,
    priceModel: "xpivot-seedance25-1080",
    upstreamModelId: "seedance-2.5-1080p",
    resolution: "1080P", credits: 126, billingType: "per_request", unitCostUsdCents: 700,
    rateFenPerSecond: 0, estimatedModelCostFen: 700, reservedCostFen: 840,
  },
  [XPIVOT25_2K_MODEL_ID]: {
    modelId: XPIVOT25_2K_MODEL_ID,
    priceModel: "xpivot-seedance25-2k",
    upstreamModelId: "seedance-2.5-2k",
    resolution: "2K", credits: 144, billingType: "per_request", unitCostUsdCents: 800,
    rateFenPerSecond: 0, estimatedModelCostFen: 800, reservedCostFen: 960,
  },
  [XPIVOT25_4K_MODEL_ID]: {
    modelId: XPIVOT25_4K_MODEL_ID,
    priceModel: "xpivot-seedance25-4k",
    upstreamModelId: "seedance-2.5-4k",
    resolution: "4K", credits: 180, billingType: "per_request", unitCostUsdCents: 1000,
    rateFenPerSecond: 0, estimatedModelCostFen: 1000, reservedCostFen: 1200,
  },
} as const;
export type XpivotModelId = keyof typeof XPIVOT_MODELS;
export const XPIVOT_SPEC = {
  provider: "xpivot",
  model: "xpivot-seedance",
  resolution: "480P",
  duration: 5,
  credits: 75,
  estimatedModelCostFen: 60,
  reservedCostFen: 72,
  dailyBudgetFen: 500, // ¥5/day, inside the site-wide ¥30/day cap
  singleCapFen: 400, // ¥4 single-task comprehensive cap
  concurrency: 1,
} as const;
export function xpivotUpstreamModel(priceModel?: string | null): string {
  for (const m of Object.values(XPIVOT_MODELS))
    if (m.priceModel === priceModel || m.modelId === priceModel)
      return m.upstreamModelId;
  throw Error("unknown xpivot model"); // never fall back to another model
}
const XPIVOT_BASE_URLS = ["https://www.xpivot.top/v1", "https://xpivot.top/v1"];
export function xpivotBaseUrl(): string | null {
  const raw = (process.env.XPIVOT_BASE_URL || XPIVOT_BASE_URLS[0]).trim()
    .replace(/\/+$/, "");
  // Exact official endpoint only: no other host, port, path, query,
  // fragment or credentials (S-1 P0 domain allowlist).
  return XPIVOT_BASE_URLS.includes(raw) ? raw : null;
}
export function xpivotMockEnabled() {
  return process.env.NODE_ENV === "test" && process.env.XPIVOT_MOCK === "1";
}
// Admission (new orders / new submissions) vs in-flight processing are
// separate switches: closing admission stops new orders, but jobs already
// submitted upstream must still be queried, downloaded and settled.
export function xpivotAdmissionOpen() {
  return process.env.XPIVOT_ADMISSION === "open";
}
export function xpivotTransportEnabled() {
  return (
    process.env.XPIVOT_ENABLED === "true" &&
    Boolean(process.env.XPIVOT_API_KEY?.trim()) &&
    xpivotBaseUrl() !== null
  );
}
export function xpivotRealEnabled() {
  return xpivotTransportEnabled() && xpivotAdmissionOpen();
}
export function isXpivot25(priceModel?: string | null) {
  return typeof priceModel === "string" && priceModel.startsWith("xpivot-seedance25-");
}
// Independent 2.5 gate: both switches + positive budget required for real
// calls. Defaults (unset) = closed, budget 0.
export function xpivot25BudgetFen() {
  const n = Number(process.env.XPIVOT25_BUDGET_FEN || 0);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
// Zero requests by default (0015); enabling a round is a deliberate act.
export function xpivot25MaxRequests() {
  const n = Number(process.env.XPIVOT25_MAX_REQUESTS || 0);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
// Independent token: 2.5 never uses XPIVOT_API_KEY and vice versa, so a
// limited 2.5 token caps exposure even if 2.0 switches are on.
export function xpivot25TransportEnabled() {
  return process.env.XPIVOT25_ENABLED === "true"
    && Boolean(process.env.XPIVOT25_API_KEY?.trim()) && xpivotBaseUrl() !== null;
}
export function xpivot25KeyConfigured() {
  return Boolean(process.env.XPIVOT25_API_KEY?.trim());
}
export function xpivot25AdmissionOpen() {
  return process.env.XPIVOT25_ADMISSION === "open";
}
export function xpivot25RealEnabled() {
  return xpivot25TransportEnabled() && xpivot25AdmissionOpen()
    && xpivot25BudgetFen() > 0 && xpivot25MaxRequests() > 0;
}
export function xpivotUnavailable(priceModel?: string | null): string | null {
  // 2.5 gate is fully independent of the 2.0 switches/token (and vice versa).
  if (isXpivot25(priceModel))
    return xpivotMockEnabled() || xpivot25RealEnabled() ? null : "XPIVOT25_DISABLED";
  if (xpivotMockEnabled() || xpivotRealEnabled()) return null;
  if (process.env.XPIVOT_ENABLED !== "true") return "XPIVOT_DISABLED";
  if (!process.env.XPIVOT_API_KEY?.trim()) return "XPIVOT_NOT_CONFIGURED";
  return "XPIVOT_UNAVAILABLE";
}

export interface VideoProviderAdapter {
  submit(input: {
    imageBase64: string;
    imageMime: string;
    prompt: string;
    resolution: string;
    duration: number;
    aspect?: string;
    priceModel?: string;
    // Frozen order snapshot: submit must use this exact upstream id, never
    // re-derive it from current price/config at process time.
    upstreamModelId?: string;
    imageUrl?: string;
    audioUrl?: string;
  }): Promise<string>;
  query(providerId: string, priceModel?: string): Promise<
    | { status: "processing" }
    | { status: "failed" }
    | { status: "unknown" }
    | { status: "completed"; videoUrl: string }
  >;
  download(videoUrl: string, priceModel?: string): Promise<Uint8Array>;
}

export const XPIVOT25_ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4", "adaptive"];
function validateSpec(input: { resolution: string; duration: number; aspect?: string; priceModel?: string }) {
  const m = Object.values(XPIVOT_MODELS).find(
    (x) => x.priceModel === input.priceModel || x.modelId === input.priceModel);
  if (input.priceModel && !m) throw Error("unknown xpivot model");
  const res = m?.resolution ?? "480P";
  // 2.5 per-request: any whole second 4-30, price unchanged. 2.0 stays 5s.
  const flex = isXpivot25(m?.priceModel);
  const durOk = flex
    ? Number.isSafeInteger(input.duration) && input.duration >= 4 && input.duration <= 30
    : input.duration === 5;
  const aspectOk = flex
    ? XPIVOT25_ASPECTS.includes(input.aspect ?? "9:16")
    : ["9:16", "16:9"].includes(input.aspect ?? "9:16");
  if (input.resolution !== res || !durOk || !aspectOk) throw Error("invalid spec");
  return m;
}
const mockVideo = new TextEncoder().encode("0000ftypisom");
export const mockXpivotAdapter: VideoProviderAdapter = {
  async submit(input) {
    if (!xpivotMockEnabled()) throw Error("disabled");
    validateSpec(input);
    if (!input.imageBase64 || !input.prompt) throw Error("invalid input");
    return "mock-xpivot-" + crypto.randomUUID();
  },
  async query(providerId) {
    if (!xpivotMockEnabled()) throw Error("disabled");
    if (!providerId.startsWith("mock-xpivot-")) return { status: "unknown" };
    return { status: "completed", videoUrl: "mock://xpivot/video.mp4" };
  },
  async download(videoUrl) {
    if (!xpivotMockEnabled() || videoUrl !== "mock://xpivot/video.mp4")
      throw Error("host");
    return mockVideo;
  },
};

function authHeaders(priceModel?: string) {
  const key = isXpivot25(priceModel)
    ? process.env.XPIVOT25_API_KEY : process.env.XPIVOT_API_KEY;
  return {
    Authorization: `Bearer ${key!.trim()}`,
    "Content-Type": "application/json",
  };
}
function transportFor(priceModel?: string) {
  return isXpivot25(priceModel) ? xpivot25TransportEnabled() : xpivotTransportEnabled();
}
function isPublicHostname(host: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)
    && host !== "localhost" && !host.endsWith(".local")
    && !host.endsWith(".invalid") && !/^\d+\.\d+\.\d+\.\d+$/.test(host);
}
export function xpivotDownloadUrl(raw: string): URL {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  const configured = (process.env.XPIVOT_DOWNLOAD_HOSTS || "")
    .split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  // Any malformed entry (wildcard/scheme/port/path/IP) invalidates the
  // whole configured allowlist — config errors reject, never widen.
  if (configured.some((h) => !isPublicHostname(h))) throw Error("host");
  const allow = configured.length > 0 ? configured : ["www.xpivot.top", "xpivot.top"];
  if (
    url.protocol !== "https:" || url.username || url.password || url.port ||
    !isPublicHostname(host) || !allow.includes(host)
  )
    throw Error("host");
  return url;
}
export const realXpivotAdapter: VideoProviderAdapter = {
  async submit(input) {
    if (isXpivot25(input.priceModel) ? !xpivot25RealEnabled() : !xpivotRealEnabled())
      throw Error("disabled");
    validateSpec(input);
    if (!input.imageBase64 || !input.prompt) throw Error("invalid input");
    const res = await fetch(`${xpivotBaseUrl()}/video/generations`, {
      method: "POST",
      headers: authHeaders(input.priceModel),
      body: JSON.stringify({
        model: input.upstreamModelId?.trim() || xpivotUpstreamModel(input.priceModel),
        prompt: input.prompt,
        // First frame: top-level `url` (public URL when available, else
        // the data URI built from the uploaded image) plus legacy `image`.
        url: input.imageUrl || `data:${input.imageMime || "image/png"};base64,${input.imageBase64}`,
        image: `data:${input.imageMime || "image/png"};base64,${input.imageBase64}`,
        ...(input.audioUrl ? { audio_url: input.audioUrl } : {}),
        duration: input.duration,
        aspect_ratio: input.aspect ?? "9:16",
      }),
      redirect: "manual", // never follow redirects with the Bearer key
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw await upstreamHttpError("submit", res);
    const data = (await res.json()) as Record<string, unknown>;
    const id = data.task_id ?? data.id;
    if (typeof id !== "string" || !id)
      throw Error(`submit_no_id:keys=${Object.keys(data).slice(0, 12).join(",")}`);
    return id;
  },
  async query(providerId, priceModel) {
    if (!transportFor(priceModel)) throw Error("disabled");
    const res = await fetch(
      `${xpivotBaseUrl()}/video/generations/${encodeURIComponent(providerId)}`,
      { headers: authHeaders(priceModel), redirect: "manual",
        signal: AbortSignal.timeout(60000) },
    );
    if (res.status === 404) return { status: "unknown" };
    if (!res.ok) throw await upstreamHttpError("query", res);
    const data = (await res.json()) as Record<string, unknown>;
    const status = String(data.status ?? "").toLowerCase();
    if (["queued", "pending", "processing", "running", "in_progress"].includes(status))
      return { status: "processing" };
    if (["failed", "error", "cancelled", "canceled"].includes(status))
      return { status: "failed" };
    if (["completed", "succeeded", "success"].includes(status)) {
      const list = Array.isArray(data.data) ? data.data : [];
      const first = (list[0] ?? {}) as Record<string, unknown>;
      const url = data.result_url ?? data.video_url ?? first.url;
      if (typeof url !== "string" || !url) return { status: "unknown" };
      xpivotDownloadUrl(url); // throws "host" on untrusted download domain
      return { status: "completed", videoUrl: url };
    }
    return { status: "unknown" };
  },
  async download(videoUrl, priceModel) {
    if (!transportFor(priceModel)) throw Error("disabled");
    const url = xpivotDownloadUrl(videoUrl);
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60000) });
    if (res.status === 401 || res.status === 403 || res.status === 410) throw Error("expired");
    if (res.status >= 300 && res.status < 400) throw Error("redirect");
    const size = Number(res.headers.get("content-length"));
    if (
      res.status !== 200 || res.redirected || !res.body ||
      !Number.isSafeInteger(size) || size < 12 || size > 32 * 1024 * 1024 ||
      !/^video\/mp4(?:;|$)/i.test(res.headers.get("content-type") ?? "")
    )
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
  },
};
export function xpivotAdapter(): VideoProviderAdapter {
  return xpivotMockEnabled() ? mockXpivotAdapter : realXpivotAdapter;
}
