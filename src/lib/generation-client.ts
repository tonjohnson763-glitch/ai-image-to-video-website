export const upgradeMessage = "浏览器缺少安全加密能力，请升级浏览器后再提交。";

export function requirePaymentCrypto(api = globalThis.crypto) {
  if (typeof api?.subtle?.digest !== "function" || typeof TextEncoder === "undefined" ||
      (typeof api.randomUUID !== "function" && typeof api.getRandomValues !== "function"))
    throw new Error(upgradeMessage);
}

export function secureUUID(api = globalThis.crypto): string {
  requirePaymentCrypto(api);
  if (typeof api.randomUUID === "function") return api.randomUUID();
  const bytes = api.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join("-");
}

// Keep cancellation active through response body consumption.
export async function withDeadline<T>(ms: number, parent: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, ms);
  if (parent?.aborted) abort();
  else parent?.addEventListener("abort", abort);
  try { return await run(controller.signal); }
  finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
}

// A node can have several unresolved intents if the user edits and reverts.
// Keep only digests, not the image or prompt. A confirmed acceptance ends
// that intent so an explicit subsequent generation can use a fresh key.
export class RequestKeys {
  private keys = new Map<string, string>();
  async acquire(node: string, body: string) {
    requirePaymentCrypto();
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const id = node + ":" + Array.from(new Uint8Array(bytes)).join(".");
    const key = this.keys.get(id) ?? secureUUID();
    this.keys.set(id, key);
    return { key, accept: () => {
      if (this.keys.get(id) === key) this.keys.delete(id);
    }};
  }
}

// Only an actual handoff to polling owns the busy state past this call.
export async function submitImage(
  submit: () => Promise<boolean>, release: () => void,
) {
  let polling = false;
  try { polling = await submit(); }
  finally { if (!polling) release(); }
}

// Advance only on a confirmed completion of the current job. Consume the
// continuation synchronously so overlapping visibility/interval ticks are safe.
export function videoBatch(count: number, submit: (index: number) => Promise<string | null>, first = 1) {
  let current: string | null = null;
  let index = first - 1;
  let started = false;
  let stopped = false;
  async function next() {
    if (stopped || index >= count) return;
    current = await submit(++index);
  }
  return {
    start() {
      if (started) return;
      started = true;
      return next();
    },
    complete(id: string) {
      if (stopped || !current || current !== id || index >= count) return false;
      current = null;
      void next();
      return true;
    },
    stop() { stopped = true; current = null; },
  };
}
