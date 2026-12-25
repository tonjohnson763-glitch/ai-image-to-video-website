// 玄枢 (XPIVOT) Seedance adapter — real transport implemented per the
// platform's New API documentation (docs.newapi.pro), prices in RMB as
// confirmed by Jordan. Real calls stay OFF by default:
// - XPIVOT_ENABLED must be exactly "true" AND XPIVOT_ADMISSION exactly
//   "open" AND XPIVOT_API_KEY present (key alone never enables).
// - XPIVOT_BASE_URL optional, defaults to https://www.xpivot.top/v1.
// - XPIVOT_MOCK=1 offline mock, honoured only under NODE_ENV=test.
// - XPIVOT_DOWNLOAD_HOSTS optional comma-separated allowlist for result
//   video hosts; default is only www.xpivot.top / xpivot.top (no broad
//   wildcards such as *.aliyuncs.com). Setting it replaces the default.
//   Private / loopback / IP-literal hosts always rejected, redirects
//   never followed.
export const XPIVOT_MODEL_ID = "xpivot-seedance-480";
export const XPIVOT_MINI_MODEL_ID = "xpivot-seedance-mini-480";
export const XPIVOT_MODELS = {
  [XPIVOT_MINI_MODEL_ID]: {
    modelId: XPIVOT_MINI_MODEL_ID,
    priceModel: "xpivot-seedance-mini",
    upstreamModelId: "seedance2.0-mini-sx-480p",
    rateFenPerSecond: 6, // ¥0.06/s
    estimatedModelCostFen: 30, // ¥0.30 per 5s
    reservedCostFen: 36, // +20% overhead
  },
  [XPIVOT_MODEL_ID]: {
    modelId: XPIVOT_MODEL_ID,
    priceModel: "xpivot-seedance",
    upstreamModelId: "seedance2.0-sx-480p",
    rateFenPerSecond: 12, // ¥0.12/s
    estimatedModelCostFen: 60, // ¥0.60 per 5s
    reservedCostFen: 72, // +20% overhead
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
  return XPIVOT_MODELS[XPIVOT_MODEL_ID].upstreamModelId;
}
export function xpivotBaseUrl(): string | null {
  const raw = (process.env.XPIVOT_BASE_URL || "https://www.xpivot.top/v1").trim();
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return raw.replace(/\/+$/, "");
  } catch {
    return null;
  }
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
export function xpivotUnavailable(): string | null {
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
    priceModel?: string;
    imageUrl?: string;
    audioUrl?: string;
  }): Promise<string>;
  query(providerId: string): Promise<
    | { status: "processing" }
    | { status: "failed" }
    | { status: "unknown" }
    | { status: "completed"; videoUrl: string }
  >;
  download(videoUrl: string): Promise<Uint8Array>;
}

const mockVideo = new TextEncoder().encode("0000ftypisom");
export const mockXpivotAdapter: VideoProviderAdapter = {
  async submit(input) {
    if (!xpivotMockEnabled()) throw Error("disabled");
    if (input.resolution !== "480P" || input.duration !== 5)
      throw Error("invalid spec");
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

function authHeaders() {
  return {
    Authorization: `Bearer ${process.env.XPIVOT_API_KEY!.trim()}`,
    "Content-Type": "application/json",
  };
}
export function xpivotDownloadUrl(raw: string): URL {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  const configured = (process.env.XPIVOT_DOWNLOAD_HOSTS || "")
    .split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  const allow = configured.length > 0 ? configured : ["www.xpivot.top", "xpivot.top"];
  if (
    url.protocol !== "https:" || url.username || url.password ||
    host === "localhost" || host.endsWith(".local") || host.endsWith(".invalid") ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":") ||
    !allow.includes(host)
  )
    throw Error("host");
  return url;
}
export const realXpivotAdapter: VideoProviderAdapter = {
  async submit(input) {
    if (!xpivotRealEnabled()) throw Error("disabled");
    if (input.resolution !== "480P" || input.duration !== 5)
      throw Error("invalid spec");
    if (!input.imageBase64 || !input.prompt) throw Error("invalid input");
    const res = await fetch(`${xpivotBaseUrl()}/video/generations`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        model: xpivotUpstreamModel(input.priceModel),
        prompt: input.prompt,
        // First frame: top-level `url` (public URL when available, else
        // the data URI built from the uploaded image) plus legacy `image`.
        url: input.imageUrl || `data:${input.imageMime || "image/png"};base64,${input.imageBase64}`,
        image: `data:${input.imageMime || "image/png"};base64,${input.imageBase64}`,
        ...(input.audioUrl ? { audio_url: input.audioUrl } : {}),
        duration: 5,
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw Error("submit failed");
    const data = (await res.json()) as Record<string, unknown>;
    const id = data.task_id ?? data.id;
    if (typeof id !== "string" || !id) throw Error("submit failed");
    return id;
  },
  async query(providerId) {
    if (!xpivotTransportEnabled()) throw Error("disabled");
    const res = await fetch(
      `${xpivotBaseUrl()}/video/generations/${encodeURIComponent(providerId)}`,
      { headers: authHeaders(), signal: AbortSignal.timeout(60000) },
    );
    if (res.status === 404) return { status: "unknown" };
    if (!res.ok) throw Error("query failed");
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
  async download(videoUrl) {
    if (!xpivotTransportEnabled()) throw Error("disabled");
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
