// EVA-33: strict idempotency for image/language paid calls.
export { validIdempotencyKey } from "./idempotency-key.ts";
export async function requestFingerprint(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(hash).toString("hex");
}
