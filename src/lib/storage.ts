// Unified object storage: Backblaze B2 (S3-compatible, free tier, no card)
// is the default; a bound R2 bucket (VIDEOS) remains an optional override.
// Private bucket only — objects are read back through Worker routes that
// check ownership, never via public URLs. Keys come from server secrets.
export interface ObjectStore {
  list?(opts: { limit: number; cursor?: string }): Promise<{
    objects: Array<{ key: string; uploaded: Date; size?: number }>;
    truncated: boolean;
    cursor?: string;
  }>;
  put(key: string, data: string | Uint8Array | ReadableStream): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; text(): Promise<string> } | null>;
  delete(key: string): Promise<void>;
}

type B2Config = { endpoint: string; region: string; bucket: string; keyId: string; appKey: string };

export function b2Config(env: Record<string, string | undefined> = process.env): B2Config | null {
  const endpoint = env.B2_ENDPOINT?.trim().replace(/\/$/, "");
  const bucket = env.B2_BUCKET?.trim();
  const keyId = env.B2_KEY_ID?.trim();
  const appKey = env.B2_APPLICATION_KEY?.trim();
  if (!endpoint || !bucket || !keyId || !appKey) return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  // Region from explicit var or s3.<region>.backblazeb2.com host.
  const region = env.B2_REGION?.trim() || url.hostname.match(/^s3\.([\w-]+)\.backblazeb2\.com$/)?.[1];
  if (!region) return null;
  return { endpoint, region, bucket, keyId, appKey };
}
export const b2Configured = () => b2Config() !== null;

// Free-tier guard: refuse new paid orders before freezing credits when the
// bucket approaches the 10GB free cap. Default soft limit 9GB.
export function b2SoftLimitBytes(env: Record<string, string | undefined> = process.env) {
  const n = Number(env.B2_SOFT_LIMIT_BYTES);
  return Number.isFinite(n) && n > 0 ? n : 9_000_000_000;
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

// AWS Signature V4 for B2's S3-compatible API.
export async function signedB2Request(cfg: B2Config, method: string, key: string,
  body?: Uint8Array, query = "", now = new Date()) {
  const url = new URL(`${cfg.endpoint}/${cfg.bucket}/${key.split("/").map(encodeURIComponent).join("/")}${query}`);
  const payloadHash = await sha256Hex(body ?? new Uint8Array());
  const amzDate = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const date = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate,
  };
  const signed = Object.keys(headers).sort().join(";");
  const canonical = [method, url.pathname, url.search.slice(1),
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
  const call = async (method: string, key: string, body?: Uint8Array, query = "") => {
    const { url, headers } = await signedB2Request(cfg, method, key, body, query);
    return fetchFn(url, { method, headers, body: body as BodyInit | undefined });
  };
  return {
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
    async delete(key) {
      const res = await call("DELETE", key);
      if (!res.ok && res.status !== 404) throw Error("storage_delete_" + res.status);
    },
    async list({ limit, cursor }) {
      const q = `?list-type=2&max-keys=${limit}` +
        (cursor ? `&continuation-token=${encodeURIComponent(cursor)}` : "");
      const res = await call("GET", "", undefined, q);
      if (!res.ok) throw Error("storage_list_" + res.status);
      const xml = await res.text();
      const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map((m) => ({
        key: m[1].match(/<Key>([^<]*)<\/Key>/)?.[1] ?? "",
        uploaded: new Date(m[1].match(/<LastModified>([^<]*)<\/LastModified>/)?.[1] ?? 0),
        size: Number(m[1].match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0),
      })).filter((o) => o.key);
      const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
      const next = xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1];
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
      if (total >= b2SoftLimitBytes()) return false;
      if (!r.truncated) return true;
      cursor = r.cursor;
    }
    return false;
  } catch { return false; }
}
