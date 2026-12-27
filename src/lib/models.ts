// HappyWan 价格展示，实际冻结依据 D1 model_prices。

export interface VideoModel {
  id: string; name: string; desc: string; badge?: string;
  credits5s: number; provider: "seedance" | "kling" | "wan" | "xpivot";
  maxDuration: string; audio: boolean;
}
export const VIDEO_MODELS: VideoModel[] = [
  { id:"seedance-2.5", name:"Seedance 2.5", desc:"720p · 音画一起生成 · 多图参考 · 人物一致性强", badge:"推荐", credits5s:15, provider:"seedance", maxDuration:"最长 30 秒", audio:true },
  { id:"seedance-2.5-flash", name:"Seedance 2.5 Flash", desc:"720p · 有音频 · 更快更便宜，适合批量试稿", credits5s:10, provider:"seedance", maxDuration:"720p", audio:true },
  { id:"kling-3.0", name:"Kling 3.0 Standard", desc:"720p · 有音频 · 运镜与人物动作成熟", credits5s:9, provider:"kling", maxDuration:"最长 15 秒", audio:true },
  { id:"happywan480", name:"HappyWan 480P", desc:"480P · 5 秒 · 阿里云百炼官方 · 固定 5 秒", badge:"低成本", credits5s:75, provider:"wan", maxDuration:"固定 5 秒", audio:false },
  { id:"happywan-720", name:"HappyWan 720P", desc:"720P · 固定 5 秒", credits5s:150, provider:"wan", maxDuration:"固定 5 秒", audio:false },
  { id:"xpivot-seedance-mini-480", name:"Seedance Mini 480P · 玄枢", desc:"480P · 固定 5 秒 · 玄枢（未接通前不展示、不可生成）", credits5s:75, provider:"xpivot", maxDuration:"固定 5 秒", audio:false },
  { id:"xpivot-seedance-480", name:"Seedance 480P · 玄枢", desc:"480P · 固定 5 秒 · 玄枢（未接通前不展示、不可生成）", credits5s:75, provider:"xpivot", maxDuration:"固定 5 秒", audio:false },
  { id:"xpivot-seedance25-480", name:"Seedance 2.5 480P · 玄枢", desc:"480P · 按次 · 玄枢（未开放）", credits5s:450, provider:"xpivot", maxDuration:"固定 5 秒", audio:false },
  { id:"xpivot-seedance25-720", name:"Seedance 2.5 720P · 玄枢", desc:"720P · 按次 · 玄枢（未开放）", credits5s:150, provider:"xpivot", maxDuration:"固定 5 秒", audio:false },
];
// Form mode sent to /api/generate, derived from the selected model's
// provider and whether that provider is connected: xpivot models must
// send "xpivot" (never "demo", which the server rejects for xpivot),
// wan sends "real", everything else is a demo.
export function generateMode(provider: VideoModel["provider"], connected: boolean): "xpivot" | "real" | "demo" {
  if (!connected) return "demo";
  if (provider === "xpivot") return "xpivot";
  if (provider === "wan") return "real";
  return "demo";
}
export function videoCredits(modelId:string, duration:number){
  const m=VIDEO_MODELS.find(x=>x.id===modelId)??VIDEO_MODELS[0];
  return Math.round(m.credits5s*((m.provider==="wan"||m.provider==="xpivot")?5:duration)/5*10)/10;
}
export interface ImageModel { id:string; name:string; desc:string; credits:number; badge?:string; }
// MJ V8.2 经第三方 BeatAPI 接口接入（非 Midjourney 官方 API）。
// 成本（2026-12-12 文档）：relax $0.055/次出 4 张、fast $0.08/次、upscale $0.02/次。
export const IMAGE_MODELS: ImageModel[] = [
  { id:"mj-relax", name:"MJ V8.2 · Relax", desc:"一次出 4 张 · 约 2-5 分钟 · 适合试稿与批量出图", credits:0.3 },
  { id:"mj-fast", name:"MJ V8.2 · Fast", desc:"一次出 4 张 · 约 1-3 分钟 · 日常创作主力档", badge:"推荐", credits:0.5 },
];
