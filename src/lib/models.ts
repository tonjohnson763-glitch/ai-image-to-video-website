import { EVA_CATALOG } from "./eva-catalog";
import { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG } from "./eva-llm-catalog";
export { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG };
// HappyWan 价格展示，实际冻结依据 D1 model_prices。

export interface VideoModel {
  id: string; name: string; desc: string; badge?: string;
  credits5s: number; provider: "seedance" | "kling" | "wan" | "xpivot" | "eva";
  family?: string; resolutions?: string[]; creditsPerSecond?: number;
  maxDuration: string; audio: boolean;
  minDuration: number; maxDurationSec: number; aspects: string[];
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
  { id:"xpivot-seedance25-720", name:"Seedance 2.5 720P", desc:"720P · 4–30秒 · 按次计费（时长不加价）· 已接密钥 · 内测待开启", badge:"推荐", credits5s:90, provider:"xpivot", maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"xpivot-seedance25-1080", name:"Seedance 2.5 1080P", desc:"1080P · 4–30秒 · 按次计费（时长不加价）· 已接密钥 · 内测待开启", credits5s:126, provider:"xpivot", maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"xpivot-seedance25-2k", name:"Seedance 2.5 2K", desc:"2K · 4–30秒 · 按次计费（时长不加价）· 已接密钥 · 内测待开启", credits5s:144, provider:"xpivot", maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"xpivot-seedance25-4k", name:"Seedance 2.5 4K", desc:"4K · 4–30秒 · 按次计费（时长不加价）· 已接密钥 · 内测待开启", credits5s:180, provider:"xpivot", maxDuration:"4–30 秒", audio:false, ...FLEX },
  { id:"happywan480", name:"HappyWan 480P", desc:"480P · 固定 5 秒 · 未开放", badge:"低成本", credits5s:75, provider:"wan", maxDuration:"固定 5 秒", audio:false, ...FIXED },
  { id:"happywan-720", name:"HappyWan 720P", desc:"720P · 固定 5 秒 · 未开放", credits5s:150, provider:"wan", maxDuration:"固定 5 秒", audio:false, ...FIXED },
  { id:"xpivot-seedance-mini-480", name:"Seedance Mini 480P", desc:"480P · 固定 5 秒 · 未开放", credits5s:75, provider:"xpivot", maxDuration:"固定 5 秒", audio:false, ...FIXED },
  { id:"xpivot-seedance-480", name:"Seedance 480P", desc:"480P · 固定 5 秒 · 未开放", credits5s:75, provider:"xpivot", maxDuration:"固定 5 秒", audio:false, ...FIXED },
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
export function videoCredits(modelId:string, duration:number){
  const m=ALL_VIDEO_MODELS.find(x=>x.id===modelId)??VIDEO_MODELS[0];
  if (m.provider==="eva") return Math.ceil((m.creditsPerSecond??0)*duration);
  return Math.round(m.credits5s*((m.provider==="wan"||m.provider==="xpivot")?5:duration)/5*10)/10;
}
// EVA API 视频按秒分组 54 个模型项目（2026-12-27 核实）。售价=进货
// ¥/秒×1.8（1元=10积分）；credits5s 为默认分辨率 5 秒参考价。
// 生成开关默认关闭（enabled 由 /api/mode 判定），未接密钥不扣积分。
export const EVA_MODELS: VideoModel[] = EVA_CATALOG.map((m) => {
  const res = "720P" in m.rates ? "720P" : Object.keys(m.rates)[0];
  const perSec = Math.ceil(m.rates[res] * 18 * 10) / 10;
  return {
    id: m.id, name: m.name, family: m.family, provider: "eva" as const,
    desc: `EVA按秒 · ${Object.keys(m.rates).join("/")} · ${m.minDuration}–${m.maxDurationSec}秒 · 进货¥${m.rates[res]}/秒起 · 待开启`,
    credits5s: Math.ceil(perSec * 5), creditsPerSecond: perSec,
    resolutions: Object.keys(m.rates),
    maxDuration: `${m.minDuration}–${m.maxDurationSec} 秒`, audio: false,
    minDuration: m.minDuration, maxDurationSec: m.maxDurationSec, aspects: VIDEO_ASPECTS,
  };
});
export const ALL_VIDEO_MODELS: VideoModel[] = [...VIDEO_MODELS, ...EVA_MODELS];
export interface ImageModel { id:string; name:string; desc:string; credits:number; badge?:string; }
// MJ V8.2 经第三方 BeatAPI 接口接入（非 Midjourney 官方 API）。
// 成本（2026-12-12 文档）：relax $0.055/次出 4 张、fast $0.08/次、upscale $0.02/次。
export const IMAGE_MODELS: ImageModel[] = [
  { id:"mj-relax", name:"MJ V8.2 · Relax", desc:"一次出 4 张 · 约 2-5 分钟 · 适合试稿与批量出图", credits:0.3 },
  { id:"mj-fast", name:"MJ V8.2 · Fast", desc:"一次出 4 张 · 约 1-3 分钟 · 日常创作主力档", badge:"推荐", credits:0.5 },
];
