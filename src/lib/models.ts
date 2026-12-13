// 多模型目录（演示定价）：积分⚡为本站演示标价，未接支付、未扣费。
// 成本参考 2026-12-11 核查：Seedance 2.5 火山方舟 720p 约 ¥1.51/秒，
// Flash 约 ¥0.99/秒，Kling 3.0 Standard 有音频约 $0.126/秒；
// Wan2.2 为开源自托管路线（云 GPU 按量），本站暂未接真实后端。
// 正式收费前必须按官方控制台重新核价，并办执照接微信/支付宝商户号。

export interface VideoModel {
  id: string; name: string; desc: string; badge?: string;
  credits5s: number; provider: "seedance" | "kling" | "wan";
  maxDuration: string; audio: boolean;
}
export const VIDEO_MODELS: VideoModel[] = [
  { id:"seedance-2.5", name:"Seedance 2.5", desc:"720p · 音画一起生成 · 多图参考 · 人物一致性强", badge:"推荐", credits5s:15, provider:"seedance", maxDuration:"最长 30 秒", audio:true },
  { id:"seedance-2.5-flash", name:"Seedance 2.5 Flash", desc:"720p · 有音频 · 更快更便宜，适合批量试稿", credits5s:10, provider:"seedance", maxDuration:"720p", audio:true },
  { id:"kling-3.0", name:"Kling 3.0 Standard", desc:"720p · 有音频 · 运镜与人物动作成熟", credits5s:9, provider:"kling", maxDuration:"最长 15 秒", audio:true },
  { id:"wan2.2", name:"Wan2.2 百炼官方档", desc:"720p · 无声 · 阿里云百炼官方 · 固定 5 秒", badge:"低成本", credits5s:3, provider:"wan", maxDuration:"固定 5 秒", audio:false },
];
export function videoCredits(modelId:string, duration:number){
  const m=VIDEO_MODELS.find(x=>x.id===modelId)??VIDEO_MODELS[0];
  return Math.round(m.credits5s*duration/5*10)/10;
}
export interface ImageModel { id:string; name:string; desc:string; credits:number; badge?:string; }
// MJ V8.2 经第三方 BeatAPI 接口接入（非 Midjourney 官方 API）。
// 成本（2026-12-12 文档）：relax $0.055/次出 4 张、fast $0.08/次、upscale $0.02/次。
export const IMAGE_MODELS: ImageModel[] = [
  { id:"mj-relax", name:"MJ V8.2 · Relax", desc:"一次出 4 张 · 约 2-5 分钟 · 适合试稿与批量出图", credits:0.3 },
  { id:"mj-fast", name:"MJ V8.2 · Fast", desc:"一次出 4 张 · 约 1-3 分钟 · 日常创作主力档", badge:"推荐", credits:0.5 },
];
