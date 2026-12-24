// HappyWan only. No public endpoint or caller-defined model/parameters.
function endpoint() {
  const workspace = process.env.DASHSCOPE_WORKSPACE_ID?.trim();
  const region = process.env.DASHSCOPE_REGION?.trim() || "cn-hongkong";
  const label = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;
  if (!workspace || !label.test(workspace) || !label.test(region)) return null;
  return `https://${workspace}.${region}.maas.aliyuncs.com`;
}
export function isBailianConfigured() {
  return Boolean(endpoint() && process.env.DASHSCOPE_API_KEY?.trim());
}
function cfg() {
  if (!isBailianConfigured()) throw new Error("HappyWan 未配置");
  return { base: endpoint(), key: process.env.DASHSCOPE_API_KEY!.trim(), model: "happywan" };
}
export function validSpec(resolution: unknown, duration: unknown) {
  return (resolution === "480P" || resolution === "720P") && duration === 5;
}
type DashJson = {
  code?: string;
  message?: string;
  output?: {
    task_id?: string;
    task_status?: string;
    video_url?: string;
    code?: string;
    message?: string;
  };
};
export async function submitBailianWan(input: {
  imageBase64: string;
  imageMime: string;
  prompt: string;
  duration: number;
  resolution: string;
  negativePrompt?: string;
}): Promise<string> {
  if (!validSpec(input.resolution, input.duration)) throw new Error("invalid spec");
  const c = cfg();
  const parameters = { resolution: input.resolution, duration: 5 };
  const res = await fetch(`${c.base}/api/v1/services/aigc/video-generation/video-synthesis`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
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
  if (!res.ok || !taskId) throw new Error("HappyWan 请求失败");
  return taskId;
}
export async function queryBailianTask(providerTaskId: string): Promise<{
  status: "processing" | "completed" | "failed";
  videoUrl: string | null;
  error?: string;
}> {
  const c = cfg();
  const res = await fetch(`${c.base}/api/v1/tasks/${encodeURIComponent(providerTaskId)}`, {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Bearer ${c.key}` },
  });
  const json = (await res.json().catch(() => ({}))) as DashJson;
  if (!res.ok) throw new Error("HappyWan 请求失败");
  const state = json.output?.task_status;
  if (state === "SUCCEEDED") return { status: "completed", videoUrl: json.output?.video_url ?? null };
  if (state === "FAILED" || state === "CANCELED" || state === "UNKNOWN")
    return {
      status: "failed",
      videoUrl: null,
      error: json.output?.message ?? json.message ?? "百炼侧生成失败，请重试",
    };
  return { status: "processing", videoUrl: null };
}
