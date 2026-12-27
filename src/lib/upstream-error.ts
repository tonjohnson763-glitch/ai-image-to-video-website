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
  return Error(detail ? `${kind}_http_${res.status}:${detail}` : `${kind}_http_${res.status}`);
}

export function uncertainReason(prefix: string, error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  const clean = sanitizeUpstreamDetail(msg);
  return clean ? `${prefix}:${clean}`.slice(0, 280) : prefix;
}

// Definitive submit rejection: the upstream answered and created no task,
// so frozen credits can be refunded immediately instead of freezing the
// job as `unknown` for manual review. Covers bad request / auth / model
// errors (4xx), rate limiting (429), and EVA/New-API "no available
// channel" 503s (2026-12-28: muse-video-2.0 model_not_found 无可用渠道).
// Generic 5xx, network failures and timeouts stay uncertain: the task
// may exist upstream and must be reconciled before refunding.
export function isDefinitiveSubmitRejection(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  const match = msg.match(/_http_(\d{3})(?::([\s\S]*))?$/);
  if (!match) return false;
  const status = Number(match[1]);
  const detail = match[2] ?? "";
  if (status >= 400 && status < 500) return true;
  if (status === 503 && /model_not_found|无可用渠道|no available channel|distributor/i.test(detail))
    return true;
  return false;
}
