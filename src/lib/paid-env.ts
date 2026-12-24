import { getCloudflareContext } from "@opennextjs/cloudflare";
import { generationEnabled, isBailianConfigured } from "./bailian";
import type { Bindings } from "./paid";
export function resources(): Partial<Bindings> {
  try {
    return getCloudflareContext().env as Partial<Bindings>;
  } catch {
    return {};
  }
}
export function bindings(): Bindings | null {
  const env = resources();
  return env.DB && env.VIDEOS && env.WAN_QUEUE ? (env as Bindings) : null;
}
export function unavailable() {
  const env = resources();
  if (!isBailianConfigured()) return "PROVIDER_NOT_CONFIGURED";
  if (!env.VIDEOS) return "STORAGE_NOT_CONFIGURED";
  if (!env.WAN_QUEUE) return "QUEUE_NOT_CONFIGURED";
  if (!env.DB || !generationEnabled()) return "GENERATION_UNAVAILABLE";
  return null;
}
export function wanReady() {
  return !unavailable();
}
