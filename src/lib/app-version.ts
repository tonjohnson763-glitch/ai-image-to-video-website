// Public version info for support and deploy verification. Only a
// sanitized version string is exposed: never env values, secrets, or
// upstream details. Set NEXT_PUBLIC_APP_VERSION at build/deploy time.
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/;

export function sanitizeAppVersion(raw: string | undefined): string {
  const value = raw?.trim() ?? "";
  return SAFE_VERSION.test(value) ? value : "unknown";
}

export function buildVersionReport(rawVersion: string | undefined, now = new Date()) {
  return {
    ok: true,
    service: "keylife",
    version: sanitizeAppVersion(rawVersion),
    timestamp: now.toISOString(),
  };
}
