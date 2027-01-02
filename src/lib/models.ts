import { EVA_CATALOG } from "./eva-catalog";
import { EVA_REQUEST_CATALOG } from "./eva-request-catalog";
import { EVA_TOKEN_CATALOG, TOKEN_TOKENS_PER_SECOND } from "./eva-token-catalog.ts";
import { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG } from "./eva-llm-catalog";
import { referenceLimit } from "./video-references.ts";
import { supportsFirstLastFrame } from "./first-last-frame.ts";
import { cleanDisplayName } from "./public-model.ts";
export { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG };
// HappyWan 价格展示，实际冻结依据 D1 model_prices。

export interface VideoModel {
  id: string; name: string; desc: string; badge?: string;
  credits5s: number; provider: "seedance" | "kling" | "wan" | "xpivot" | "eva";
  family?: string; resolutions?: string[]; creditsPerSecond?: number;
  billing?: "second" | "request" | "token"; creditsByResolution?: Record<string, number>;
  resolution?: string; creditsPerSecondByResolution?: Record<string, number>;
  maxDuration: string; audio: boolean; supportsFirstLastFrame?: boolean; referenceLimit?: number;
  minDuration: number; maxDurationSec: number; aspects: string[]; unavailable?: boolean;
}
// Seedance 2.5 (per-request): any whole second 4-30, price per request
// does NOT change with duration. Expanded aspect ratios incl. adaptive.
export const VIDEO_ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4", "adaptive"];
export const ASPECT_LABELS: Record<string, string> = {
  "9:16": "竖屏", "16:9": "横屏", "1:1": "方形", "3:4": "竖版",
  "4:3": "横版", "21:9": "宽银幕", "2:3": "竖版", "3:2": "横版", "4:5": "竖版", "5:4": "横版", adaptive: "跟随原图",
};
export const DURATION_PRESETS = [4, 5, 10, 15, 20, 30];
const FIXED = { minDuration: 5, maxDurationSec: 5, aspects: ["9:16", "16:9"] };
const FLEX = { minDuration: 4, maxDurationSec: 30, aspects: VIDEO_ASPECTS };
export const VIDEO_MODELS: VideoModel[] = [
  { id:"xpivot-seedance25-720", name:"Seedance 2.5 720P", desc:"720P · 4–30秒 · 按次计费（时长不加价）", badge:"推荐", credits5s:90, provider:"xpivot", resolution:"720P", resolutions:["720P"], maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"xpivot-seedance25-1080", name:"Seedance 2.5 1080P", desc:"1080P · 4–30秒 · 按次计费（时长不加价）", credits5s:126, provider:"xpivot", resolution:"1080P", resolutions:["1080P"], maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"xpivot-seedance25-2k", name:"Seedance 2.5 2K", desc:"2K · 4–30秒 · 按次计费（时长不加价）", credits5s:144, provider:"xpivot", resolution:"2K", resolutions:["2K"], maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"xpivot-seedance25-4k", name:"Seedance 2.5 4K", desc:"4K · 4–30秒 · 按次计费（时长不加价）", credits5s:180, provider:"xpivot", resolution:"4K", resolutions:["4K"], maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"happywan480", name:"HappyWan 480P", desc:"480P · 固定 5 秒", badge:"低成本", credits5s:75, provider:"wan", resolution:"480P", resolutions:["480P"], maxDuration:"固定 5 秒", audio:false, ...FIXED },
  { id:"happywan-720", name:"HappyWan 720P", desc:"720P · 固定 5 秒", credits5s:150, provider:"wan", resolution:"720P", resolutions:["720P"], maxDuration:"固定 5 秒", audio:false, ...FIXED },
  { id:"xpivot-seedance-mini-480", name:"Seedance Mini 480P", desc:"480P · 固定 5 秒", credits5s:75, provider:"xpivot", resolution:"480P", resolutions:["480P"], maxDuration:"固定 5 秒", audio:false, ...FIXED },
  { id:"xpivot-seedance-480", name:"Seedance 480P", desc:"480P · 固定 5 秒", credits5s:75, provider:"xpivot", resolution:"480P", resolutions:["480P"], maxDuration:"固定 5 秒", audio:false, ...FIXED },
];
// Form mode sent to /api/generate, derived from the selected model's
// provider and whether that provider is connected: xpivot models must
// send "xpivot" (never "demo", which the server rejects for xpivot),
// wan sends "real", everything else is a demo.
export function generateMode(provider: VideoModel["provider"], connected: boolean): "xpivot" | "eva" | "real" | "demo" {
  if (!connected) return "demo";
  if (provider === "xpivot") return "xpivot";
  if (provider === "eva") return "eva";
  if (provider === "wan") return "real";
  return "demo";
}
export function videoCredits(modelId:string, duration:number, resolution?:string){
  const m=ALL_VIDEO_MODELS.find(x=>x.id===modelId)??VIDEO_MODELS[0];
  if (m.provider==="eva") {
    if (m.billing === "request") {
      const c = (resolution && m.creditsByResolution?.[resolution]) || m.credits5s;
      return Math.max(0.1, Math.ceil(c * 10 - 1e-9) / 10);
    }
    const perSec = (resolution && m.creditsPerSecondByResolution?.[resolution]) || m.creditsPerSecond || 0;
    return Math.max(0.1, Math.ceil(perSec*duration*10 - 1e-9) / 10);
  }
  return m.credits5s;
}
// 清晰度按键：模型内显示 480P/720P/1080P/2K/4K（EVA 另含其
// 特有档位如 768P），不支持/未接入的档位置灰不可选。玄枢 2.5 与
// HappyWan 的档位对应各自模型 ID，点选即切换模型并按该档扣费。
export const RESOLUTION_TIERS = ["480P", "720P", "1080P", "2K", "4K"];
export interface ResolutionOption { resolution:string; enabled:boolean; modelId:string; credits:number|null; }
const TIER_GROUPS: Record<string, Record<string,string>> = {
  "xpivot-seedance25-720": {"720P":"xpivot-seedance25-720","1080P":"xpivot-seedance25-1080","2K":"xpivot-seedance25-2k","4K":"xpivot-seedance25-4k"},
  "happywan480": {"480P":"happywan480","720P":"happywan-720"},
};
TIER_GROUPS["xpivot-seedance25-1080"]=TIER_GROUPS["xpivot-seedance25-720"];
TIER_GROUPS["xpivot-seedance25-2k"]=TIER_GROUPS["xpivot-seedance25-720"];
TIER_GROUPS["xpivot-seedance25-4k"]=TIER_GROUPS["xpivot-seedance25-720"];
TIER_GROUPS["happywan-720"]=TIER_GROUPS["happywan480"];
export function resolutionOptions(modelId:string, duration:number): ResolutionOption[] {
  const m=ALL_VIDEO_MODELS.find(x=>x.id===modelId)??VIDEO_MODELS[0];
  const tiers=[...RESOLUTION_TIERS, ...(m.resolutions??[]).filter(r=>!RESOLUTION_TIERS.includes(r))];
  return tiers.map((resolution)=>{
    const group=TIER_GROUPS[modelId];
    if (group) {
      const target=group[resolution];
      return { resolution, enabled:Boolean(target), modelId:target??modelId,
        credits: target? videoCredits(target,duration,resolution): null };
    }
    const enabled=(m.resolutions??[]).includes(resolution);
    return { resolution, enabled, modelId, credits: enabled? videoCredits(modelId,duration,resolution): null };
  });
}
export function defaultResolution(modelId:string): string {
  const m=ALL_VIDEO_MODELS.find(x=>x.id===modelId)??VIDEO_MODELS[0];
  if (m.resolution) return m.resolution;
  return m.resolutions?.includes("720P")? "720P": (m.resolutions?.[0]??"720P");
}
// EVA API 视频按秒分组 59 个模型项目（2026-12-27 核实）。售价=进货
// ¥/秒×1.8（1元=10积分）；credits5s 为默认分辨率 5 秒参考价。
// 生成开关默认关闭（enabled 由 /api/mode 判定），未接密钥不扣积分。
// Wan 3.0 两条（GPT V2.0 降价方案）：每秒单价先四舍五入到 0.1
// 积分再乘秒数；其他模型保持原口径（整单向上取整到 0.1）。
const WAN3_PER_SECOND_ROUNDED = new Set(["eva-wan3-0-video", "eva-wan3-0-video-prime"]);
export const EVA_MODELS: VideoModel[] = EVA_CATALOG.map((m) => {
  const res = "720P" in m.rates ? "720P" : Object.keys(m.rates)[0];
  const roundPerSec = WAN3_PER_SECOND_ROUNDED.has(m.id);
  const perSecOf = (rate: number) => roundPerSec
    ? Math.round(rate * 180) / 10
    : Math.round(rate * 18 * 10000) / 10000;
  const perSec = perSecOf(m.rates[res]);
  const byRes = Object.fromEntries(Object.entries(m.rates).map(([r,rate])=>[r, perSecOf(rate)]));
  return {
    id: m.id, name: cleanDisplayName(m.name), family: m.family, provider: "eva" as const, billing: "second" as const,
    desc: `按秒计费 · ${Object.keys(m.rates).join("/")} · ${m.minDuration}–${m.maxDurationSec}秒${supportsFirstLastFrame(m.upstream) ? " · 支持首尾帧双图输入" : ""}`, supportsFirstLastFrame: supportsFirstLastFrame(m.upstream),
    referenceLimit: referenceLimit(m.upstream),
    credits5s: Math.max(0.1, Math.ceil(perSec * 50 - 1e-9) / 10), creditsPerSecond: perSec,
    resolution: res, creditsPerSecondByResolution: byRes,
    resolutions: Object.keys(m.rates),
    maxDuration: `${m.minDuration}–${m.maxDurationSec} 秒`, audio: false,
    minDuration: m.minDuration, maxDurationSec: m.maxDurationSec, aspects: VIDEO_ASPECTS,
  };
});
// EVA API 视频按次分组 42 个模型（EVA-04，2026-12-27 核实），与按秒
// 并列、互不自动切换。售价=进货 ¥/条×1.8（1元=10积分，向上取整）。
// 独立密钥 EVA_REQUEST_API_KEY、独立开关默认全关，未开启不扣积分。
export const EVA_REQUEST_MODELS: VideoModel[] = EVA_REQUEST_CATALOG.map((m) => {
  const res = "720P" in m.prices ? "720P" : Object.keys(m.prices)[0];
  const byRes = Object.fromEntries(Object.entries(m.prices).map(([r,price])=>[r, Math.max(0.1, Math.ceil(price*180 - 1e-9) / 10)]));
  return {
    id: m.id, name: cleanDisplayName(m.name), family: m.family, provider: "eva" as const, billing: "request" as const,
    desc: `按次计费 · ${Object.keys(m.prices).join("/")} · ${m.minDuration}–${m.maxDurationSec}秒 · 按条计费时长不加价${supportsFirstLastFrame(m.upstream) ? " · 支持首尾帧双图输入" : ""}`, supportsFirstLastFrame: supportsFirstLastFrame(m.upstream),
    referenceLimit: referenceLimit(m.upstream),
    credits5s: byRes[res], creditsByResolution: byRes,
    resolution: res, resolutions: Object.keys(m.prices),
    maxDuration: `${m.minDuration}–${m.maxDurationSec} 秒`, audio: false,
    minDuration: m.minDuration, maxDurationSec: m.maxDurationSec, aspects: VIDEO_ASPECTS, unavailable: m.unavailable === true,
  };
});

// EVA 官转按 Token 计费 11 个模型（2027-01-02）。展示价为预估：
// 预估 tokens/秒 × 无参考视频费率 ×1.8（1元=10积分），实际按
// 上游 usage 结算退差。归入按秒栏展示，desc 明示按 token 预估。
export const EVA_TOKEN_MODELS: VideoModel[] = EVA_TOKEN_CATALOG.map((m) => {
  const res = "720P" in m.tokenRates ? "720P" : Object.keys(m.tokenRates)[0];
  const perSecOf = (resolution: string) =>
    TOKEN_TOKENS_PER_SECOND[resolution] * m.tokenRates[resolution].noRef * 18 / 1_000_000;
  const byRes = Object.fromEntries(Object.keys(m.tokenRates).map((r) => [r, perSecOf(r)]));
  const perSec = byRes[res];
  return {
    id: m.id, name: cleanDisplayName(m.name), family: m.family, provider: "eva" as const, billing: "token" as const,
    desc: `按Token计费（预估） · ${Object.keys(m.tokenRates).join("/")} · ${m.minDuration}–${m.maxDurationSec}秒 · 按实际用量结算退差${supportsFirstLastFrame(m.upstream) ? " · 支持首尾帧双图输入" : ""}`, supportsFirstLastFrame: supportsFirstLastFrame(m.upstream),
    referenceLimit: referenceLimit(m.upstream),
    credits5s: Math.max(0.1, Math.ceil(perSec * 50 - 1e-9) / 10), creditsPerSecond: perSec,
    resolution: res, creditsPerSecondByResolution: byRes,
    resolutions: Object.keys(m.tokenRates),
    maxDuration: `${m.minDuration}–${m.maxDurationSec} 秒`, audio: false,
    minDuration: m.minDuration, maxDurationSec: m.maxDurationSec, aspects: VIDEO_ASPECTS,
  };
});
export const ALL_VIDEO_MODELS: VideoModel[] = [...VIDEO_MODELS, ...EVA_MODELS, ...EVA_TOKEN_MODELS, ...EVA_REQUEST_MODELS];
// VIDEO02 计费分类：按秒生成（EVA 按秒 59 + 按Token 11）/ 按次生成
// （玄枢·HappyWan 8 + EVA 按次 43）。VIDEO_MODELS 未标 billing 的均为按次。
export type BillingMode = "second" | "request";
export function billingModeOf(modelId: string): BillingMode {
  const m = ALL_VIDEO_MODELS.find((x) => x.id === modelId);
  return m?.billing === "second" || m?.billing === "token" ? "second" : "request";
}
export function modelsForBilling(mode: BillingMode): VideoModel[] {
  return ALL_VIDEO_MODELS.filter((m) => billingModeOf(m.id) === mode);
}
export interface ImageModel { id:string; name:string; desc:string; credits:number; badge?:string; }
// 图片页只保留 EVA 生图模型（27 个，见 eva-public-catalog）；
// MJ Relax/Fast 两项已取消，不再展示。
export const IMAGE_MODELS: ImageModel[] = [];

// Compare only this model's selectable tiers. Some non-EVA resolution
// buttons switch to a different product with its own price.
export function videoStartingPrice(m: VideoModel): string {
  if (m.unavailable) return "暂不可用";
  if (m.provider !== "eva") return `${m.credits5s}积分/次`;
  const seconds = Math.max(2, m.minDuration);
  const tiers = (m.resolutions ?? []).filter((r) => RESOLUTION_TIERS.includes(r));
  if (!tiers.length || seconds > Math.min(60, m.maxDurationSec)) return "暂无可用规格";
  const min = Math.min(...tiers.map((r) => videoCredits(m.id, seconds, r)));
  return `${min}积分/条起${m.billing === "second" ? `（${seconds}秒）` : m.billing === "token" ? `（${seconds}秒预估）` : ""}`;
}

export function batchPrice(unit: number, count: number) {
  const total = Math.round(unit * count * 10) / 10;
  return { total, label: `单价 ${unit} 积分 × ${count} 条，合计 ${total} 积分` };
}

// Keep the catalog's J/L/P labels. Unnumbered routes only have a provider.
export function canvasModelName(model: VideoModel) {
  return cleanDisplayName(model.name);
}
