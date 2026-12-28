// EVA-33: strict idempotency for image/language paid calls.
export function validIdempotencyKey(raw: string | null): string | null {
  const k = (raw || "").trim();
  return /^[A-Za-z0-9_-]{16,64}$/.test(k) ? k : null;
}
export async function requestFingerprint(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(hash).toString("hex");
}
