export function validIdempotencyKey(raw: string | null): string | null {
  const k = (raw || "").trim();
  return /^[A-Za-z0-9_-]{16,64}$/.test(k) ? k : null;
}
