// Unified object storage: Backblaze B2 (S3-compatible, free tier, no card)
// is the default; a bound R2 bucket (VIDEOS) remains an optional override.
// Private bucket only — objects are read back through Worker routes that
// check ownership, never via public URLs. Keys come from server secrets.
export interface ObjectStore {
  readonly softLimitBytes?: number;
  list?(opts: { limit: number; cursor?: string; prefix?: string }): Promise<{
    objects: Array<{ key: string; uploaded: Date; size?: number }>;
    truncated: boolean;
    cursor?: string;
  }>;
  put(key: string, data: string | Uint8Array | ReadableStream): Promise<unknown>;
  get(key: string, options?: { range: { offset: number; length: number } }): Promise<{ body: ReadableStream; text(): Promise<string> } | null>;
  getRange?(key: string, range: string): Promise<{ body: ReadableStream; status: number;
    contentRange: string | null; contentLength: string | null } | null>;
  head?(key: string): Promise<{ size: number } | null>;
  delete(key: string): Promise<void>;
}

type B2Config = { endpoint: string; region: string; bucket: string; keyId: string; appKey: string; softLimitBytes?: number; timeoutMs?: number };

export function b2Config(env: Record<string, unknown> = process.env): B2Config | null {
  const read = (name: string) => typeof env[name] === "string" ? env[name].trim() : "";
  const endpoint = read("B2_ENDPOINT").replace(/\/$/, "");
  const bucket = read("B2_BUCKET");
  const keyId = read("B2_KEY_ID");
  const appKey = read("B2_APPLICATION_KEY");
  if (!endpoint || !bucket || !keyId || !appKey) return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  // Endpoint allowlist: only the formal Backblaze S3 host for one region.
  // No credentials, nonstandard port, path, query or fragment; an explicit
  // B2_REGION must agree with the host region (no cross-region signing).
  const hostRegion = url.hostname.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/)?.[1];
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.port || (url.pathname !== "/" && url.pathname !== "") || !hostRegion) return null;
  const region = read("B2_REGION") || hostRegion;
  if (region !== hostRegion) return null;
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) return null;
  const timeout = Number(env.B2_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeout) && timeout >= 1000 && timeout <= 60000 ? timeout : 15000;
  return { endpoint, region, bucket, keyId, appKey, softLimitBytes: b2SoftLimitBytes(env), timeoutMs };
}
export const b2Configured = () => b2Config() !== null;

// Same resolution for fetch, queue and scheduled handlers. Never mix credentials
// from different environments or pass raw Worker bindings to the signer.
export function storageFromEnv(env: Record<string, unknown> & { VIDEOS?: ObjectStore }) {
  return env.VIDEOS ?? b2Storage(b2Config(env));
}

// Free-tier guard: refuse new paid orders before freezing credits when the
// bucket approaches the 10GB free cap. Default soft limit 8GB (E-5: keep
// 2GB headroom for in-flight delivery, cleanup lag and listing drift).
export function b2SoftLimitBytes(env: Record<string, unknown> = process.env) {
  const n = Number(env.B2_SOFT_LIMIT_BYTES);
  return Number.isFinite(n) && n > 0 ? n : 8_000_000_000;
}

const enc = new TextEncoder();
async function sha256Hex(data: string | Uint8Array) {
  const buf = await crypto.subtle.digest("SHA-256", (typeof data === "string" ? enc.encode(data) : data) as BufferSource);
  return Buffer.from(buf).toString("hex");
}
async function hmac(key: Uint8Array | string, data: string) {
  const k = await crypto.subtle.importKey("raw", (typeof key === "string" ? enc.encode(key) : key) as BufferSource,
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

// SigV4 uses RFC 3986 escapes (including %20 for spaces). Opaque tokens
// enter as raw values and are encoded once, never as form-urlencoded data.
function awsEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (ch) =>
    "%" + ch.charCodeAt(0).toString(16).toUpperCase());
}

type Query = Record<string, string> | string;
function canonicalQuery(query: Query) {
  // The exported signer also accepts its original encoded query string.
  // Literal '+' in an S3 query represents a plus, never a form space.
  const pairs = typeof query === "string"
    ? [...new URLSearchParams(query.replace(/\+/g, "%2B"))]
    : Object.entries(query);
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return pairs
    .map(([key, value]) => [awsEncode(key), awsEncode(value)] as const)
    .sort(([a, v], [b, w]) => compare(a, b) || compare(v, w))
    .map(([key, value]) => key + "=" + value)
    .join("&");
}

// S3 XML text must be unescaped once before reusing a cursor or object key.
function xmlText(value: string) {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (_, name: string) =>
    entities[name] ?? String.fromCodePoint(Number(name.slice(1).replace(/^x/, "0x"))));
}

// AWS Signature V4 for B2's S3-compatible API.
export async function signedB2Request(cfg: B2Config, method: string, key: string,
  body?: Uint8Array, query: Query = {}, now = new Date()) {
  const url = new URL(`${cfg.endpoint}/${cfg.bucket}/${key.split("/").map(awsEncode).join("/")}`);
  const search = canonicalQuery(query);
  url.search = search;
  const payloadHash = await sha256Hex(body ?? new Uint8Array());
  const amzDate = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const date = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate,
  };
  const signed = Object.keys(headers).sort().join(";");
  const canonical = [method, url.pathname, search,
    Object.keys(headers).sort().map((h) => `${h}:${headers[h]}`).join("\n") + "\n",
    signed, payloadHash].join("\n");
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonical)].join("\n");
  let k: Uint8Array | string = "AWS4" + cfg.appKey;
  for (const part of [date, cfg.region, "s3", "aws4_request"]) k = await hmac(k, part);
  const signature = Buffer.from(await hmac(k, toSign)).toString("hex");
  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${cfg.keyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
  return { url: url.toString(), headers };
}

export function b2Storage(cfg = b2Config(), fetchFn: typeof fetch = fetch): ObjectStore | null {
  if (!cfg) return null;
  const call = async (method: string, key: string, body?: Uint8Array, query?: Query, extra?: Record<string, string>) => {
    const { url, headers } = await signedB2Request(cfg, method, key, body, query);
    Object.assign(headers, extra ?? {});
    // Hard timeout + never follow redirects: a 3xx to an untrusted host
    // surfaces as a storage error instead of leaking the signed request.
    return fetchFn(url, { method, headers, body: body as BodyInit | undefined, redirect: "manual",
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 15000) });
  };
  return {
    softLimitBytes: cfg.softLimitBytes,
    async put(key, data) {
      const bytes = typeof data === "string" ? enc.encode(data)
        : data instanceof Uint8Array ? data
        : new Uint8Array(await new Response(data).arrayBuffer());
      const res = await call("PUT", key, bytes);
      if (!res.ok) throw Error("storage_put_" + res.status);
    },
    async get(key) {
      const res = await call("GET", key);
      if (res.status === 404) return null;
      if (!res.ok || !res.body) throw Error("storage_get_" + res.status);
      return { body: res.body, text: () => res.clone().text() };
    },
    async getRange(key, range) {
      const res = await call("GET", key, undefined, undefined, { range });
      if (res.status === 404) return null;
      if (res.status === 416) return { body: res.body!, status: 416,
        contentRange: res.headers.get("content-range"), contentLength: "0" };
      if (!res.ok || !res.body) throw Error("storage_get_" + res.status);
      return { body: res.body, status: res.status,
        contentRange: res.headers.get("content-range"),
        contentLength: res.headers.get("content-length") };
    },
    // No B2 head(): HeadObject returned 403 with the least-privilege
    // bucket-only key (E-5.4, 17/18). No business caller needs it; size
    // comes from GET bytes or LIST exact match. Do not widen key scope.
    async delete(key) {
      const res = await call("DELETE", key);
      if (!res.ok && res.status !== 404) throw Error("storage_delete_" + res.status);
    },
    async list({ limit, cursor, prefix }) {
      const q: Record<string, string> = { "list-type": "2", "max-keys": String(limit) };
      if (cursor) q["continuation-token"] = cursor;
      if (prefix !== undefined) q.prefix = prefix;
      const res = await call("GET", "", undefined, q);
      if (!res.ok) throw Error("storage_list_" + res.status);
      const xml = await res.text();
      const flag = xml.match(/<IsTruncated>\s*(true|false)\s*<\/IsTruncated>/)?.[1];
      if (!flag || !/<ListBucketResult\b[^>]*>[\s\S]*<\/ListBucketResult>/.test(xml))
        throw Error("storage_list_format");
      const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, item]) => {
        const key = item.match(/<Key>([^<]+)<\/Key>/)?.[1];
        const uploaded = new Date(item.match(/<LastModified>([^<]*)<\/LastModified>/)?.[1] ?? "");
        const size = Number(item.match(/<Size>(\d+)<\/Size>/)?.[1]);
        if (!key || !Number.isFinite(uploaded.getTime()) || !Number.isSafeInteger(size))
          throw Error("storage_list_object");
        return { key: xmlText(key), uploaded, size };
      });
      const count = xml.match(/<KeyCount>(\d+)<\/KeyCount>/)?.[1];
      if (objects.length !== (xml.match(/<Contents>/g)?.length ?? 0) ||
          (count !== undefined && Number(count) !== objects.length)) throw Error("storage_list_format");
      const truncated = flag === "true";
      const next = xmlText(xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1] ?? "");
      if (truncated && (!next || next === cursor)) throw Error("storage_list_cursor");
      return { objects, truncated, cursor: truncated ? next : undefined };
    },
  };
}

// True when usage is under the soft limit; unknown usage fails closed for
// new orders only (in-flight delivery/cleanup never call this).
export async function storageQuotaOk(store: ObjectStore | null | undefined): Promise<boolean> {
  if (!store?.list) return true; // R2 path: no free-tier guard needed
  try {
    let total = 0, cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await store.list({ limit: 1000, cursor });
      total += r.objects.reduce((s, o) => s + (o.size ?? 0), 0);
      if (total >= (store.softLimitBytes ?? b2SoftLimitBytes())) return false;
      if (!r.truncated) return true;
      cursor = r.cursor;
    }
    return false;
  } catch { return false; }
}
