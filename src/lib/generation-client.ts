// A node can have several unresolved intents if the user edits and reverts.
// Keep only digests, not the image or prompt. A confirmed acceptance ends
// that intent so an explicit subsequent generation can use a fresh key.
export class RequestKeys {
  private keys = new Map<string, string>();
  async acquire(node: string, body: string) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const id = node + ":" + Array.from(new Uint8Array(bytes)).join(".");
    const key = this.keys.get(id) ?? crypto.randomUUID();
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
