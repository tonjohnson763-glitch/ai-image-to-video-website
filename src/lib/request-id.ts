export const REQUEST_ID_HEADER = "x-request-id";

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * 复用上游传入的合法请求 ID，便于跨服务串联日志；
 * 非法或缺失时生成新的 UUID，避免日志注入与超长头。
 */
export function resolveRequestId(incoming: string | null | undefined): string {
  const value = incoming?.trim();
  if (value && SAFE_REQUEST_ID.test(value)) return value;
  return crypto.randomUUID();
}
