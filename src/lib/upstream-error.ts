// Sanitized upstream error detail for job `reason` + Worker logs.
// Never include credentials: strip Bearer tokens, sk- keys and long
// base64 blobs, collapse whitespace, cap length. The HTTP status and a
// short upstream message excerpt are what we need to diagnose a failed
// submit/query (2026-12-28 XuanShu submit_uncertain had neither).
export function sanitizeUpstreamDetail(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer <redacted>")
    .replace(/sk-[A-Za-z0-9_\-]{8,}/g, "sk-<redacted>")
    .replace(/[A-Za-z0-9+/=]{80,}/g, "<blob>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

export async function upstreamHttpError(kind: string, res: Response): Promise<Error> {
  let detail = "";
  try {
    detail = sanitizeUpstreamDetail(await res.text());
  } catch {
    detail = "";
  }
  const reqId = sanitizeUpstreamDetail(res.headers.get("x-oneapi-request-id") ?? "").slice(0, 64);
  const suffix = [detail, reqId ? `req=${reqId}` : ""].filter(Boolean).join(" ");
  return Error(suffix ? `${kind}_http_${res.status}:${suffix}` : `${kind}_http_${res.status}`);
}

export function uncertainReason(prefix: string, error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  const clean = sanitizeUpstreamDetail(msg);
  return clean ? `${prefix}:${clean}`.slice(0, 280) : prefix;
}

// Definitive submit rejection: upstream answered, created no task, safe
// to auto-refund. EVA-FIX-01 tightened: 408/409/425/429 and ALL 5xx
// (incl. 502/503/504 and no-channel 503) are NOT auto-refunded — the
// task may exist upstream; freeze as unknown for reconciliation.
export function isDefinitiveSubmitRejection(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  const match = msg.match(/_http_(\d{3})(?::([\s\S]*))?$/);
  if (!match) return false;
  const status = Number(match[1]);
  return status >= 400 && status < 500
    && ![408, 409, 425, 429].includes(status);
}
