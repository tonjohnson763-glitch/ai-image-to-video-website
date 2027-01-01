// Sanitized server-error log record. Never include the error message,
// stack, headers, cookies or query string: they can carry user data,
// upstream identity or secrets into log storage.
export type ServerErrorLogInput = {
  digest?: unknown;
  method?: unknown;
  path?: unknown;
  routePath?: unknown;
  routeType?: unknown;
  routerKind?: unknown;
  renderSource?: unknown;
  revalidateReason?: unknown;
};

const SAFE_TEXT = /^[A-Za-z0-9 ._/\[\]-]+$/;
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

function safeText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || !SAFE_TEXT.test(trimmed)) return undefined;
  return trimmed;
}

function safePath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // Drop query string and fragment before validating.
  const pathname = value.split(/[?#]/, 1)[0];
  if (!pathname.startsWith("/")) return undefined;
  return safeText(pathname, 200);
}

export function buildServerErrorLog(input: ServerErrorLogInput, now = new Date()) {
  const method =
    typeof input.method === "string" && METHODS.has(input.method.toUpperCase())
      ? input.method.toUpperCase()
      : undefined;
  return {
    level: "error",
    event: "server_request_error",
    timestamp: now.toISOString(),
    digest: safeText(input.digest, 64),
    method,
    path: safePath(input.path),
    routePath: safeText(input.routePath, 200),
    routeType: safeText(input.routeType, 32),
    routerKind: safeText(input.routerKind, 32),
    renderSource: safeText(input.renderSource, 64),
    revalidateReason: safeText(input.revalidateReason, 64),
  };
}
