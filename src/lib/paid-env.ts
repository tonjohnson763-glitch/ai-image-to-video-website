import { getCloudflareContext } from "@opennextjs/cloudflare";
import { isBailianConfigured } from "./bailian";
import type { Bindings } from "./paid";

export function bindings(): Bindings | null {
  try {
    const env = getCloudflareContext().env as Partial<Bindings>;
    return env.DB && env.VIDEOS && env.WAN_QUEUE ? (env as Bindings) : null;
  } catch {
    return null;
  }
}
export function wanReady() {
  return isBailianConfigured() && !!bindings();
}
