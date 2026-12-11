// 可灵 Kling 图生视频客户端
// 认证方式（按可灵官方文档，2026-12-11 核查）：
//   官方 API 不用普通 Bearer API Key，而是用 Access Key + Secret Key
//   签发 HS256 JWT：header {"alg":"HS256","typ":"JWT"}，
//   payload {"iss": AccessKey, "exp": 现在+1800秒, "nbf": 现在-5秒}，
//   用 Secret Key 做 HMAC-SHA256 签名，请求头 Authorization: Bearer <JWT>。
//   每次请求前重新签发即可（有效期 30 分钟）。
// 接口：POST {base}/v1/videos/image2video，查询 GET {base}/v1/videos/image2video/{taskId}
//   image 字段传不带 data: 前缀的原始 base64（传 data URI 会报 1201 错误）。
//   model_name 由环境变量 KLING_MODEL 指定，默认 kling-v3，即 Kling 3.0；
//   mode 固定 std（Standard，720p），sound 默认 on（有音频），可用
//   KLING_SOUND=on/off 覆盖。Kling 3.0 支持 3-15 秒，本站 UI 目前只提供 5/10 秒。
//   成本参考（2026-12-11 核查，付款前以官方控制台为准）：
//   Kling 3.0 Standard 720p 有音频约 $0.126/秒，5 秒约 $0.63，10 秒约 $1.26。
//   negative_prompt 为旧版 image2video 文档字段；部分第三方文档称 2.5/2.6/3.0
//   可能不支持，所以只在非空时发送，真实模式无 AK/SK 尚未实测。
// 区域：全球站默认 https://api-singapore.klingai.com；中国大陆站为
//   https://api-beijing.klingai.com（账号和密钥分开），用 KLING_API_BASE_URL 覆盖。
// 注意：本文件只在配置了密钥时才会被调用；没配密钥时走 mock 模式，见 src/lib/mock.ts。

import crypto from "node:crypto";

export type KlingMode = "kling" | "mock";

export function getKlingConfig() {
  return {
    accessKey: process.env.KLING_ACCESS_KEY ?? "",
    secretKey: process.env.KLING_SECRET_KEY ?? "",
    // 兼容：有人只填了一个 KLING_API_KEY。如果它是三段式 JWT 就直接用，
    // 否则当作 Bearer token 用（部分聚合网关是这种形式）。
    apiKey: process.env.KLING_API_KEY ?? "",
    baseUrl:
      process.env.KLING_API_BASE_URL ?? "https://api-singapore.klingai.com",
    model: process.env.KLING_MODEL?.trim() || "kling-v3",
    // Kling 3.0 Standard：mode=std 对应 720p；sound 默认 on（有音频）。
    tier: "std" as const,
    resolution: "720p" as const,
    sound:
      process.env.KLING_SOUND?.trim().toLowerCase() === "off"
        ? ("off" as const)
        : ("on" as const),
  };
}

/** 是否已配置真实 Kling 调用（AK+SK 优先，其次单个 API Key）。 */
export function isKlingConfigured(): boolean {
  const c = getKlingConfig();
  return Boolean((c.accessKey && c.secretKey) || c.apiKey);
}

export function getMode(): KlingMode {
  return isKlingConfigured() ? "kling" : "mock";
}

function base64url(input: Buffer | string): string {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** 用 AK/SK 签发一个 30 分钟有效的 JWT。 */
function mintJwt(accessKey: string, secretKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({ iss: accessKey, exp: now + 1800, nbf: now - 5 }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = base64url(
    crypto.createHmac("sha256", secretKey).update(signingInput).digest(),
  );
  return `${signingInput}.${signature}`;
}

function authHeader(): string {
  const c = getKlingConfig();
  if (c.accessKey && c.secretKey) return `Bearer ${mintJwt(c.accessKey, c.secretKey)}`;
  return `Bearer ${c.apiKey}`;
}

export interface KlingSubmitInput {
  imageBase64: string; // 不带 data: 前缀的原始 base64
  prompt: string;
  duration: 5 | 10;
  aspect: "9:16" | "16:9";
  /** 负面提示词；非空时以 negative_prompt 字段发送（官方文档字段，未实测） */
  negativePrompt?: string;
}

/** 提交图生视频任务，返回可灵侧的 task_id。失败时抛错，调用方把错误写进任务。 */
export async function submitImage2Video(
  input: KlingSubmitInput,
): Promise<string> {
  const c = getKlingConfig();
  const res = await fetch(`${c.baseUrl}/v1/videos/image2video`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model_name: c.model,
      image: input.imageBase64,
      prompt: input.prompt,
      ...(input.negativePrompt?.trim()
        ? { negative_prompt: input.negativePrompt.trim() }
        : {}),
      duration: String(input.duration),
      aspect_ratio: input.aspect,
      mode: c.tier,
      sound: c.sound,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    code?: number;
    message?: string;
    data?: { task_id?: string };
  };
  if (!res.ok || json.code !== 0 || !json.data?.task_id) {
    throw new Error(
      `Kling 提交失败：${json.message ?? res.statusText}（code=${json.code ?? res.status}）`,
    );
  }
  return json.data.task_id;
}

interface KlingQueryResponse {
  code?: number;
  message?: string;
  data?: {
    task_status?: string;
    task_result?: { videos?: { url?: string }[] };
  };
}

/** 查询一次可灵任务状态，返回 {status, videoUrl}。 */
export async function queryKlingTask(
  providerTaskId: string,
): Promise<{ status: "processing" | "completed" | "failed"; videoUrl: string | null; error?: string }> {
  const c = getKlingConfig();
  const res = await fetch(
    `${c.baseUrl}/v1/videos/image2video/${providerTaskId}`,
    { headers: { Authorization: authHeader() } },
  );
  const json = (await res.json().catch(() => ({}))) as KlingQueryResponse;
  if (!res.ok || json.code !== 0 || !json.data) {
    throw new Error(
      `Kling 查询失败：${json.message ?? res.statusText}（code=${json.code ?? res.status}）`,
    );
  }
  const s = json.data.task_status ?? "";
  if (s === "succeed") {
    const url = json.data.task_result?.videos?.[0]?.url ?? null;
    return { status: "completed", videoUrl: url };
  }
  if (s === "failed") {
    return { status: "failed", videoUrl: null, error: "可灵侧生成失败" };
  }
  return { status: "processing", videoUrl: null }; // submitted / processing
}

// 真实模式不再用后台 setTimeout 轮询（Cloudflare Workers 上不可靠）：
// /api/status/[id] 每次被前端轮询时，实时调用上面的 queryKlingTask 查一次。
// 注意：真实模式没有密钥可测，本文件按可灵官方文档写，尚未实测。
