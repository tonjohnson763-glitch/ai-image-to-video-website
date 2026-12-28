// Same-origin attachment download for generated images.
//
// EVA returns signed cross-origin URLs (media.eveapis.com). A browser
// ignores the `download` attribute cross-origin, so clicking only opens
// the image instead of saving it. The route proxies the bytes from an
// exact-host allowlist (SSRF guard: https only, no credentials/port,
// redirects never followed) and re-serves them as an attachment.

export const IMAGE_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_HOSTS = ["media.eveapis.com", "api.eveapis.com", "eveapis.com", "www.eveapis.com"];

function isPublicHostname(host: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)
    && host !== "localhost" && !host.endsWith(".local")
    && !host.endsWith(".invalid") && !/^\d+\.\d+\.\d+\.\d+$/.test(host);
}

export function imageDownloadUrl(raw: string): URL {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  const configured = (process.env.EVA_IMAGE_DOWNLOAD_HOSTS || "")
    .split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (configured.some((h) => !isPublicHostname(h))) throw Error("host");
  const allow = configured.length > 0 ? configured : DEFAULT_HOSTS;
  if (url.protocol !== "https:" || url.username || url.password || url.port
    || !isPublicHostname(host) || !allow.includes(host)) throw Error("host");
  return url;
}

export interface DownloadedImage { bytes: Uint8Array; contentType: string; extension: string }

// Type/extension come from magic bytes, never from the upstream header,
// so a mislabeled or hostile payload cannot be served as HTML/script.
export function sniffImage(bytes: Uint8Array): { contentType: string; extension: string } | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return { contentType: "image/png", extension: "png" };
  if (starts(0xff, 0xd8, 0xff)) return { contentType: "image/jpeg", extension: "jpg" };
  if (bytes.length >= 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF"
    && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP")
    return { contentType: "image/webp", extension: "webp" };
  if (String.fromCharCode(...bytes.subarray(0, 4)) === "GIF8")
    return { contentType: "image/gif", extension: "gif" };
  const head = new TextDecoder().decode(bytes.subarray(0, 256)).trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg")))
    return { contentType: "image/svg+xml", extension: "svg" };
  return null;
}

function finish(bytes: Uint8Array): DownloadedImage {
  if (!bytes.length || bytes.length > IMAGE_DOWNLOAD_MAX_BYTES) throw Error("size");
  const kind = sniffImage(bytes);
  if (!kind) throw Error("not_image");
  return { bytes, ...kind };
}

function dataUriImage(raw: string): DownloadedImage {
  const m = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml)(;base64|;charset=utf-8)?,([\s\S]*)$/.exec(raw);
  if (!m) throw Error("host");
  const bytes = m[1] === ";base64"
    ? Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(decodeURIComponent(m[2]));
  return finish(bytes);
}

export async function fetchImageForDownload(
  raw: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DownloadedImage> {
  if (raw.startsWith("data:")) return dataUriImage(raw);
  const url = imageDownloadUrl(raw);
  const res = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(60000) });
  if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410)
    throw Error("expired");
  if (res.status >= 300 && res.status < 400) throw Error("redirect");
  const declared = Number(res.headers.get("content-length"));
  if (res.status !== 200 || res.redirected || !res.body
    || (Number.isSafeInteger(declared) && declared > IMAGE_DOWNLOAD_MAX_BYTES))
    throw Error("transfer");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > IMAGE_DOWNLOAD_MAX_BYTES) { await reader.cancel(); throw Error("size"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return finish(bytes);
}

export function imageDownloadFilename(taskId: string, index: number, extension: string): string {
  const safe = taskId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8) || "image";
  return `keylife-image-${safe}-${index + 1}.${extension}`;
}
