// APIMODELS 聚合平台适配层（第三方，非字节官方）：即梦 Seedance 2.5 / Flash。
// 文档依据：https://apimodels.app/docs/seedance-2-5（2026-12-13 核查）
// - 创建：POST https://api.apimodels.app/v1/video/generations，Bearer 鉴权
// - 查询：GET 同端点 ?task_id=，data.state: pending/processing/completed/failed
// - 完成：data.resultUrls[0]；失败：data.failMsg，失败不扣费/自动退款
// - 模型：seedance-2.5（720p $0.270/秒）、seedance-2.5-flash（720p $0.195/秒）
// - 图生视频：first_frame_url（https://、asset:// 或 Base64 data URL），
//   用首帧时 aspect_ratio 强制 adaptive（跟随原图），故不传 aspect_ratio。
// 环境变量：APIMODELS_API_KEY（apimodels.app 注册充值后创建，支付宝可充）。
// 没配 Key 时不调用。密钥只放服务端环境变量/Secret，勿提交 Git、勿发聊天。

export function isApimodelsConfigured(): boolean {
  return Boolean(process.env.APIMODELS_API_KEY?.trim());
}
function cfg() {
  return {
    key: process.env.APIMODELS_API_KEY?.trim() ?? "",
    base: (process.env.APIMODELS_API_BASE_URL?.trim() || "https://api.apimodels.app/v1").replace(/\/$/, ""),
  };
}
function zhError(status: number, raw?: string): string {
  if (status === 401 || status === 403) return "APIMODELS 密钥无效或无权限，请检查 Secret 是否填对";
  if (status === 402) return "APIMODELS 余额不足，请充值后再试（失败不扣费）";
  if (status === 429) return "APIMODELS 请求太频繁或并发已满，请稍后再试";
  if (status === 400) return `APIMODELS 参数被拒：${raw ?? "请检查图片规格（边长300-6000px、比例0.4-2.5）"}`;
  return `APIMODELS 请求失败（${status}）${raw ? `：${raw}` : ""}`;
}
type ApiJson = {
  code?: number; msg?: string; message?: string;
  data?: { taskId?: string; state?: string; resultUrls?: string[]; failMsg?: string };
  error?: { message?: string };
};
export async function submitApimodelsSeedance(input: {
  imageBase64: string; imageMime: string; prompt: string;
  duration: 5 | 10; flash: boolean;
}): Promise<string> {
  const c = cfg();
  const res = await fetch(`${c.base}/video/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: input.flash ? "seedance-2.5-flash" : "seedance-2.5",
      prompt: input.prompt,
      first_frame_url: `data:${input.imageMime};base64,${input.imageBase64}`,
      resolution: "720p",
      duration: input.duration,
      generate_audio: true,
      output_format: "mp4",
    }),
  });
  const json = (await res.json().catch(() => ({}))) as ApiJson;
  const taskId = json.data?.taskId;
  if (!res.ok || !taskId) throw new Error(zhError(res.status, json.msg ?? json.message ?? json.error?.message));
  return taskId;
}
export async function queryApimodelsTask(providerTaskId: string): Promise<{
  status: "processing" | "completed" | "failed"; videoUrl: string | null; error?: string;
}> {
  const c = cfg();
  const res = await fetch(`${c.base}/video/generations?task_id=${encodeURIComponent(providerTaskId)}`, {
    headers: { Authorization: `Bearer ${c.key}` },
  });
  const json = (await res.json().catch(() => ({}))) as ApiJson;
  if (!res.ok) throw new Error(zhError(res.status, json.msg ?? json.message ?? json.error?.message));
  const state = json.data?.state;
  if (state === "completed") return { status: "completed", videoUrl: json.data?.resultUrls?.[0] ?? null };
  if (state === "failed") return { status: "failed", videoUrl: null, error: json.data?.failMsg ?? "APIMODELS 侧生成失败（不扣费）" };
  return { status: "processing", videoUrl: null };
}
