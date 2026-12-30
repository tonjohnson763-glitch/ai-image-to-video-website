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
// to auto-refund. EVA-FIX-01 tightened: 408/409/425/429 and 5xx are NOT
// auto-refunded — the task may exist upstream; freeze as unknown.
// Exception (Jordan 2026-12-30, 7 H3 real tests): HTTP 503 with
// model_not_found / 无可用渠道 means the model has no channel at all,
// no task was created — fail + refund instead of freezing as unknown.
export function isDefinitiveSubmitRejection(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  const match = msg.match(/_http_(\d{3})(?::([\s\S]*))?$/);
  if (!match) return false;
  const status = Number(match[1]);
  if (status === 503 && /model_not_found|无可用渠道/.test(match[2] ?? ""))
    return true;
  return status >= 400 && status < 500
    && ![408, 409, 425, 429].includes(status);
}

// Midjourney upstream rejects prompts over 1024 chars (400, 2026-12-28).
export const MJ_PROMPT_LIMIT = 1024;
export const MJ_PROMPT_TOO_LONG = "Midjourney提示词最多1024字，请删减后重试";

// User-readable failure reason from a stored upstream detail. Never
// exposes request ids, task ids or credentials.
export function readableUpstreamError(raw: string | null | undefined): string {
  const s = sanitizeUpstreamDetail(String(raw ?? ""));
  if (/prompt must be at most 1024|at most 1024 characters/i.test(s))
    return MJ_PROMPT_TOO_LONG + "，已退积分";
  if (/permission_denied|服务异常/i.test(s))
    return "上游服务异常，请稍后重试，已退积分";
  if (/content[_ ]?(policy|filter)|moderation|sensitive/i.test(s))
    return "提示词未通过上游内容审核，请修改后重试，已退积分";
  if (/timeout|timed out/i.test(s))
    return "上游生成超时，请稍后重试，已退积分";
  if (/no available channel|no_channel|暂不可用/i.test(s))
    return "该模型上游暂不可用，请换个模型重试，已退积分";
  return "生成失败，已退积分";
}
