// 阿里云百炼官方 Wan 图生视频适配层（DashScope 异步任务）。
// 文档依据：https://help.aliyun.com/zh/model-studio/legacy-image-to-video-api-reference/（2026-12-14 核查）
// - 创建：POST {base}/api/v1/services/aigc/video-generation/video-synthesis
//   Header：Authorization Bearer、X-DashScope-Async: enable（必选，缺失报错）
// - 查询：GET {base}/api/v1/tasks/{task_id}，output.task_status:
//   PENDING/RUNNING/SUCCEEDED/FAILED/CANCELED/UNKNOWN；成功 output.video_url（24h 有效）
// - 默认模型 wan2.2-i2v-flash：固定 5 秒不可改、默认无声、resolution 480P/720P/1080P 默认 720P；
//   价格 480P ¥0.10/秒、720P ¥0.20/秒（2026-12-13 核查，以百炼控制台为准）
// - wan2.6-i2v-flash：duration 2-15 秒、resolution 720P/1080P、parameters.audio 控制有声（默认有声，
//   本站 Wan 档为无声档，显式传 audio=false 按无声计费）
// - img_url 支持公网 URL / oss:// 临时 URL / Base64 data URL；宽高比跟随首帧图
// 环境变量：DASHSCOPE_API_KEY（百炼控制台创建）；可选 DASHSCOPE_API_BASE_URL
// （默认 https://dashscope.aliyuncs.com 北京地域，现有域名仍可正常使用；
//  业务空间专属域名 https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com 亦可填）、
// DASHSCOPE_WAN_MODEL（默认 wan2.2-i2v-flash）、DASHSCOPE_WAN_RESOLUTION（默认 720P）。
// 模型、endpoint、API Key 必须同一地域，跨地域调用失败。
// 没配 Key 时不调用。密钥只放服务端环境变量/Secret，勿提交 Git、勿发聊天。

export function isBailianConfigured(): boolean {
  return Boolean(process.env.DASHSCOPE_API_KEY?.trim());
}
function cfg() {
  return {
    key: process.env.DASHSCOPE_API_KEY?.trim() ?? "",
    base: (process.env.DASHSCOPE_API_BASE_URL?.trim() || "https://dashscope.aliyuncs.com").replace(/\/$/, ""),
    model: process.env.DASHSCOPE_WAN_MODEL?.trim() || "wan2.2-i2v-flash",
    resolution: process.env.DASHSCOPE_WAN_RESOLUTION?.trim() || "720P",
  };
}
function zhError(status: number, code?: string, raw?: string): string {
  if (status === 401 || status === 403 || code === "InvalidApiKey")
    return "百炼 API Key 无效或无权限，请检查 Secret 是否填对、模型与 Key 是否同一地域";
  if (status === 402 || code === "Arrearage" || code === "InsufficientBalance")
    return "阿里云百炼账户余额不足或欠费，请充值后再试";
  if (status === 429 || code === "Throttling" || code === "RateQuotaExceeded")
    return "百炼请求太频繁或并发已满，请稍后再试";
  if (status === 400)
    return `百炼参数被拒：${raw ?? "请检查图片规格（宽高240-8000px、≤10MB）与提示词"}`;
  return `百炼请求失败（${status}）${raw ? `：${raw}` : ""}`;
}
type DashJson = {
  code?: string; message?: string;
  output?: {
    task_id?: string; task_status?: string; video_url?: string;
    code?: string; message?: string;
  };
};
export async function submitBailianWan(input: {
  imageBase64: string; imageMime: string; prompt: string;
  duration: 5 | 10; negativePrompt?: string;
}): Promise<string> {
  const c = cfg();
  const is26 = c.model.startsWith("wan2.6");
  const parameters: Record<string, unknown> = {
    resolution: c.resolution,
    prompt_extend: true,
    watermark: false,
  };
  // wan2.2 系列固定 5 秒不支持修改 duration，不传；wan2.6 传 duration 并关音频（无声档计费）。
  if (is26) { parameters.duration = input.duration; parameters.audio = false; }
  const res = await fetch(`${c.base}/api/v1/services/aigc/video-generation/video-synthesis`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${c.key}`,
      "Content-Type": "application/json",
      "X-DashScope-Async": "enable",
    },
    body: JSON.stringify({
      model: c.model,
      input: {
        prompt: input.prompt,
        ...(input.negativePrompt ? { negative_prompt: input.negativePrompt } : {}),
        img_url: `data:${input.imageMime};base64,${input.imageBase64}`,
      },
      parameters,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as DashJson;
  const taskId = json.output?.task_id;
  if (!res.ok || !taskId) throw new Error(zhError(res.status, json.code, json.message));
  return taskId;
}
export async function queryBailianTask(providerTaskId: string): Promise<{
  status: "processing" | "completed" | "failed"; videoUrl: string | null; error?: string;
}> {
  const c = cfg();
  const res = await fetch(`${c.base}/api/v1/tasks/${encodeURIComponent(providerTaskId)}`, {
    headers: { Authorization: `Bearer ${c.key}` },
  });
  const json = (await res.json().catch(() => ({}))) as DashJson;
  if (!res.ok) throw new Error(zhError(res.status, json.code, json.message));
  const state = json.output?.task_status;
  if (state === "SUCCEEDED")
    return { status: "completed", videoUrl: json.output?.video_url ?? null };
  if (state === "FAILED" || state === "CANCELED" || state === "UNKNOWN")
    return { status: "failed", videoUrl: null,
      error: json.output?.message ?? json.message ?? "百炼侧生成失败，请重试" };
  return { status: "processing", videoUrl: null };
}
