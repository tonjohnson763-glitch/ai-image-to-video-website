// Midjourney V8.2 出图客户端（第三方接口 BeatAPI，非 Midjourney 官方 API）。
// 文档：https://docs.beatapi.io/api-reference/image-api/mj-v8-2
// 密钥走 env BEATAPI_API_KEY（Cloudflare Secret / 本地 .env.local），绝不写进仓库。
// 没配密钥时 isMjConfigured() 为 false，图片页跑演示模式（占位图，不花钱）。
// 价格（2026-12-12 文档核查，按次）：relax / relax_hd $0.055、fast $0.08、
// fast_hd $0.11、upscale $0.02；失败/被拒不扣费。结果图 7 天后删除，需及时下载。

const BASE = "https://api.beatapi.io";

export function isMjConfigured(): boolean {
  return Boolean(process.env.BEATAPI_API_KEY?.trim());
}

export type MjSpeed = "relax" | "fast";

export interface MjTaskResult {
  status: "queued" | "processing" | "succeeded" | "failed";
  images: string[];
  error: string | null;
  pollAfterSeconds: number;
}

export class MjError extends Error {
  code: string;
  httpStatus: number;
  constructor(message: string, code: string, httpStatus: number) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

function friendlyError(status: number, code: string, message: string): string {
  if (status === 402 || code === "insufficient_credits")
    return "MJ 接口余额不足，请先到 BeatAPI 充值后再生成";
  if (status === 401 || code === "invalid_api_key" || code === "missing_api_key" || code === "unauthorized")
    return "MJ 接口密钥无效或未配置，请检查 Cloudflare Secret 里的 BEATAPI_API_KEY";
  if (status === 403 || code === "forbidden")
    return "当前 BeatAPI 账号/密钥无权使用 MJ 模型，请到 BeatAPI 后台确认权限";
  if (status === 429 || code === "rate_limit_exceeded")
    return "MJ 接口请求太频繁，请稍等一会儿再试";
  if (code === "content_policy_violation")
    return "提示词被 MJ 内容审核拒绝，请换个描述再试";
  if (status === 400) return `请求参数有误：${message}`;
  if (status >= 500) return "MJ 接口服务暂时不可用，请稍后重试（未扣费）";
  return message || "MJ 接口调用失败";
}

async function beatFetch(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const key = process.env.BEATAPI_API_KEY?.trim();
  if (!key) throw new MjError("MJ 接口未配置密钥", "missing_api_key", 401);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new MjError("连不上 MJ 接口服务，请稍后重试", "network_error", 503);
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = (body.error ?? {}) as { code?: string; message?: string };
    const code = err.code ?? "unknown";
    throw new MjError(friendlyError(res.status, code, err.message ?? ""), code, res.status);
  }
  return body;
}

function dataOf(body: Record<string, unknown>): Record<string, unknown> {
  return (body.data ?? body) as Record<string, unknown>;
}

/** 创建 MJ 生成任务（4 张网格图），返回 BeatAPI task id。 */
export async function createMjGenerate(opts: {
  prompt: string;
  aspectRatio: string;
  speed: MjSpeed;
  quality?: "standard" | "hd";
}): Promise<string> {
  const body = await beatFetch("/v1/images/tasks", {
    method: "POST",
    body: JSON.stringify({
      model: "mj-v8.2",
      action: "generate",
      prompt: opts.prompt,
      aspect_ratio: opts.aspectRatio,
      speed: opts.speed,
      quality: opts.quality ?? "standard",
    }),
  });
  const id = dataOf(body).id;
  if (typeof id !== "string" || !id) throw new MjError("MJ 接口未返回任务 ID", "no_task_id", 502);
  return id;
}

/** 放大四格图中的一张（index 1-4），返回新任务 id。upscale 固定价 $0.02。 */
export async function createMjUpscale(sourceTaskId: string, index: number): Promise<string> {
  const body = await beatFetch("/v1/images/tasks", {
    method: "POST",
    body: JSON.stringify({
      model: "mj-v8.2",
      action: "upscale",
      source_task_id: sourceTaskId,
      index,
    }),
  });
  const id = dataOf(body).id;
  if (typeof id !== "string" || !id) throw new MjError("MJ 接口未返回任务 ID", "no_task_id", 502);
  return id;
}

/** 查询 BeatAPI 任务状态。status 原样映射；成功时 images 为图片 URL 列表。 */
export async function getMjTask(providerTaskId: string): Promise<MjTaskResult> {
  const body = await beatFetch(`/v1/tasks/${encodeURIComponent(providerTaskId)}`);
  const d = dataOf(body);
  const rawStatus = String(d.status ?? "");
  const output = (d.output ?? null) as { media?: { url?: string }[]; url?: string } | null;
  const images = (output?.media ?? [])
    .map((m) => m.url)
    .filter((u): u is string => typeof u === "string" && u.length > 0);
  if (images.length === 0 && output?.url) images.push(output.url);
  const status: MjTaskResult["status"] =
    rawStatus === "succeeded" ? "succeeded"
    : rawStatus === "failed" ? "failed"
    : rawStatus === "queued" || rawStatus === "pending" ? "queued"
    : "processing";
  const errMsg =
    status === "failed"
      ? friendlyError(400, String(d.error_code ?? ""), String(d.error_message ?? "MJ 生成失败，未扣费"))
      : null;
  return {
    status,
    images,
    error: errMsg,
    pollAfterSeconds: typeof d.poll_after_seconds === "number" ? d.poll_after_seconds : 5,
  };
}
