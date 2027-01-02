// Client-safe model shapes and pricing helpers. The catalog itself is
// served by /api/mode (public ids + sale credits only); nothing about
// suppliers, internal ids or purchase prices belongs in this file.
export interface VideoModel {
  id: string; name: string; desc: string; badge?: string; family?: string;
  credits5s: number; resolutions?: string[]; creditsPerSecond?: number;
  billing?: "second" | "request" | "token"; creditsByResolution?: Record<string, number>;
  resolution?: string; creditsPerSecondByResolution?: Record<string, number>;
  maxDuration: string; audio: boolean; supportsFirstLastFrame?: boolean; referenceLimit?: number;
  minDuration: number; maxDurationSec: number; aspects: string[];
  unavailable?: boolean; enabled?: boolean; limit?: string; note?: string;
  demoLabel?: string;
}
export interface ImageModelPublic {
  id: string; name: string; family: string; creditsPerImage: number | null;
  enabled?: boolean; available?: boolean; limit?: string; note?: string;
  aspects?: string[]; billingNote?: string; holdCredits?: number;
}
export interface LlmModelPublic {
  id: string; name: string; family: string;
  inputCreditsPerM: number | null; outputCreditsPerM: number | null;
  creditsPerCall: number | null; enabled?: boolean; available?: boolean;
  limit?: string; note?: string;
}
export const ASPECT_LABELS: Record<string, string> = {
  "9:16": "竖屏", "16:9": "横屏", "1:1": "方形", "3:4": "竖版",
  "4:3": "横版", "21:9": "宽银幕", "2:3": "竖版", "3:2": "横版", "4:5": "竖版", "5:4": "横版", adaptive: "跟随原图",
};
export const DURATION_PRESETS = [4, 5, 10, 15, 20, 30];
export type BillingMode = "second" | "request";
export function billingModeOf(catalog: VideoModel[], modelId: string): BillingMode {
  const b = catalog.find((x) => x.id === modelId)?.billing;
  return b === "second" || b === "token" ? "second" : "request";
}
export function modelsForBilling(catalog: VideoModel[], mode: BillingMode): VideoModel[] {
  return catalog.filter((m) => billingModeOf(catalog, m.id) === mode);
}
function creditsOf(m: VideoModel, duration: number, resolution?: string): number {
  if (m.billing === "request" && m.creditsByResolution) {
    const c = (resolution && m.creditsByResolution[resolution]) || m.credits5s;
    return Math.max(0.1, Math.ceil(c * 10 - 1e-9) / 10);
  }
  if (m.billing === "second" || m.billing === "token") {
    const perSec = (resolution && m.creditsPerSecondByResolution?.[resolution]) || m.creditsPerSecond || 0;
    return Math.max(0.1, Math.ceil(perSec * duration * 10 - 1e-9) / 10);
  }
  return m.credits5s;
}
export function videoCredits(catalog: VideoModel[], modelId: string, duration: number, resolution?: string): number {
  const m = catalog.find((x) => x.id === modelId) ?? catalog[0];
  return m ? creditsOf(m, duration, resolution) : 0;
}
export const RESOLUTION_TIERS = ["480P", "720P", "1080P", "2K", "4K"];
export interface ResolutionOption { resolution: string; enabled: boolean; modelId: string; credits: number | null; }
const TIER_GROUPS: Record<string, Record<string, string>> = {
  "v-seedance25-720": { "720P": "v-seedance25-720", "1080P": "v-seedance25-1080", "2K": "v-seedance25-2k", "4K": "v-seedance25-4k" },
  "happywan480": { "480P": "happywan480", "720P": "happywan-720" },
};
TIER_GROUPS["v-seedance25-1080"] = TIER_GROUPS["v-seedance25-720"];
TIER_GROUPS["v-seedance25-2k"] = TIER_GROUPS["v-seedance25-720"];
TIER_GROUPS["v-seedance25-4k"] = TIER_GROUPS["v-seedance25-720"];
TIER_GROUPS["happywan-720"] = TIER_GROUPS["happywan480"];
export function resolutionOptions(catalog: VideoModel[], modelId: string, duration: number): ResolutionOption[] {
  const m = catalog.find((x) => x.id === modelId) ?? catalog[0];
  if (!m) return RESOLUTION_TIERS.map((resolution) => ({ resolution, enabled: false, modelId, credits: null }));
  const tiers = [...RESOLUTION_TIERS, ...(m.resolutions ?? []).filter((r) => !RESOLUTION_TIERS.includes(r))];
  return tiers.map((resolution) => {
    const group = TIER_GROUPS[m.id];
    if (group) {
      const target = group[resolution];
      return { resolution, enabled: Boolean(target), modelId: target ?? modelId,
        credits: target ? videoCredits(catalog, target, duration, resolution) : null };
    }
    const enabled = (m.resolutions ?? []).includes(resolution);
    return { resolution, enabled, modelId, credits: enabled ? videoCredits(catalog, modelId, duration, resolution) : null };
  });
}
export function defaultResolution(catalog: VideoModel[], modelId: string): string {
  const m = catalog.find((x) => x.id === modelId) ?? catalog[0];
  if (!m) return "720P";
  if (m.resolution) return m.resolution;
  return m.resolutions?.includes("720P") ? "720P" : (m.resolutions?.[0] ?? "720P");
}
export function videoStartingPrice(m: VideoModel): string {
  if (m.unavailable) return "暂不可用";
  if (!m.billing) return `${m.credits5s}积分/次`;
  const seconds = Math.max(2, m.minDuration);
  const tiers = (m.resolutions ?? []).filter((r) => RESOLUTION_TIERS.includes(r));
  if (!tiers.length || seconds > Math.min(60, m.maxDurationSec)) return "暂无可用规格";
  const min = Math.min(...tiers.map((r) => creditsOf(m, seconds, r)));
  return `${min}积分/条起${m.billing === "second" ? `（${seconds}秒）` : m.billing === "token" ? `（${seconds}秒预估）` : ""}`;
}
export function batchPrice(unit: number, count: number) {
  const total = Math.round(unit * count * 10) / 10;
  return { total, label: `单价 ${unit} 积分 × ${count} 条，合计 ${total} 积分` };
}
export function canvasModelName(model: VideoModel) { return model.name; }
export function limitText(model: { limit?: string } | undefined, firstLast?: boolean): string {
  const limits = model?.limit ?? "";
  if (firstLast === undefined) return limits;
  const current = limits.split(" · ").filter((part) => part && !/^(参考|支持首尾帧)/.test(part));
  current.push(firstLast ? "本站可上传首帧、尾帧各 1 张" : "本站仅可上传 1 张参考图");
  return current.join(" · ");
}

// Saved preferences from before the public-id switch may hold legacy model
// ids. Migrate by trying neutral-prefix candidates against the live
// catalog, so no legacy naming needs to ship in client code.
export function migrateLegacyModelId(catalogIds: ReadonlySet<string>, id: string | undefined): string | undefined {
  if (!id || catalogIds.has(id)) return id;
  const parts = id.split("-");
  if (parts.length < 2) return id;
  const candidates = [`v-${parts.slice(1).join("-")}`];
  if (parts.length > 2) {
    const rest = parts.slice(2).join("-");
    candidates.push(`vr-${rest}`, `img-${rest}`, `llm-${rest}`);
  }
  return candidates.find((c) => catalogIds.has(c)) ?? id;
}
