// Keep production disabled until the workspace and exact output hosts are verified.
// Tests intercept every request. No public DashScope fallback or cross-region retry.
export function endpoint() {
  const workspace = process.env.DASHSCOPE_WORKSPACE_ID?.trim();
  const region = process.env.DASHSCOPE_REGION?.trim() || "cn-hongkong";
  if (region !== "cn-hongkong" || !workspace || !/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(workspace))
    return null;
  return `https://${workspace}.${region}.maas.aliyuncs.com`;
}
export function isBailianConfigured() {
  return Boolean(endpoint() && process.env.DASHSCOPE_API_KEY?.trim());
}
// Only the isolated test bundler defines the offline constant. No runtime env
// binding or HTTP parameter can select the local provider in a deployed build.
declare const __KEYLIFE_OFFLINE_PACKAGE__: boolean;
export function transportEnabled() {
  return (
    (process.env.NODE_ENV === "test" ||
      (typeof __KEYLIFE_OFFLINE_PACKAGE__ !== "undefined" && __KEYLIFE_OFFLINE_PACKAGE__)) &&
    endpoint() === "https://ws-test.cn-hongkong.maas.aliyuncs.com" &&
    process.env.DASHSCOPE_API_KEY === "mock"
  );
}
// A deployment supplies its own canonical public origin. Never derive it from a request.
export function appOrigin() {
  const raw = process.env.APP_ORIGIN?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.port || ![url.origin, url.origin + "/"].includes(raw))
      return null;
    const labels = url.hostname.split(".");
    if (
      labels.length < 2 ||
      !/^[a-z]{2,63}$/.test(labels.at(-1)!) ||
      labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      /\.(local|localhost|internal)$/.test(url.hostname)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}
export function generationEnabled() {
  return transportEnabled() && !!appOrigin() && process.env.WAN_ADMISSION === "open";
}
export function validSpec(resolution: unknown, duration: unknown) {
  return ["480P","720P","1080P","2K","4K"].includes(resolution as string) && duration === 5;
}
async function request(path: string, body?: unknown) {
  if (!transportEnabled()) throw Error("disabled");
  const response = await fetch(endpoint() + path, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
    headers: {
      Authorization: `Bearer ${process.env.DASHSCOPE_API_KEY}`,
      ...(body ? { "Content-Type": "application/json", "X-DashScope-Async": "enable" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw Error("provider");
  const { output } = await response.json();
  if (!output || typeof output !== "object") throw Error("format");
  return output;
}
export async function submitBailianWan(input: {
  frameUrl: string;
  prompt: string;
  resolution: string;
  duration: number;
}): Promise<string> {
  if (!generationEnabled()) throw Error("closed");
  if (!validSpec(input.resolution, input.duration)) throw Error("invalid spec");
  const origin = appOrigin();
  if (
    !origin ||
    !input.frameUrl.startsWith(origin + "/") ||
    !/^\/api\/frame\/hw-[a-f0-9-]{36}\?token=[a-f0-9-]{72}$/.test(input.frameUrl.slice(origin.length))
  )
    throw Error("frame");
  const output = await request("/api/v1/services/aigc/video-generation/video-synthesis", {
    model: "happywan",
    input: { prompt: input.prompt, media: [{ type: "first_frame", url: input.frameUrl }] },
    parameters: { resolution: input.resolution, duration: 5, ratio: "adaptive" },
  });
  if (typeof output.task_id !== "string" || !/^[-\w]{1,160}$/.test(output.task_id))
    throw Error("format");
  return output.task_id;
}
export async function queryBailianTask(id: string) {
  const output = await request("/api/v1/tasks/" + encodeURIComponent(id));
  if (output.task_id !== undefined && output.task_id !== id) throw Error("mismatch");
  switch (output.task_status) {
    case "SUCCEEDED":
      if (typeof output.video_url !== "string" || !output.video_url) throw Error("format");
      return { status: "completed", videoUrl: output.video_url as string } as const;
    case "PENDING":
    case "RUNNING":
      return { status: "processing" } as const;
    case "FAILED":
    case "CANCELED":
      return { status: "failed" } as const;
    default:
      return { status: "unknown" } as const;
  }
}
// Exact allowlist only. Never follow Location, forward credentials or trust arbitrary OSS tenants.
export function trustedVideo(raw: string) {
  const url = new URL(raw);
  if (
    !transportEnabled() ||
    url.protocol !== "https:" ||
    url.origin !== "https://video.invalid" ||
    url.username ||
    url.password
  )
    throw Error("host");
  return url;
}
export async function downloadVideo(raw: string) {
  const url = trustedVideo(raw);
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60000) });
  if (res.status === 401 || res.status === 403 || res.status === 410) throw Error("expired");
  if (res.status >= 300 && res.status < 400) throw Error("redirect");
  const size = Number(res.headers.get("content-length"));
  if (
    res.status !== 200 ||
    res.redirected ||
    !res.body ||
    !Number.isSafeInteger(size) ||
    size < 12 ||
    size > 32 * 1024 * 1024 ||
    !/^video\/mp4(?:;|$)/i.test(res.headers.get("content-type") ?? "")
  )
    throw Error("transfer");
  const reader = res.body.getReader(),
    bytes = new Uint8Array(size);
  let n = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > size) {
      await reader.cancel();
      throw Error("oversize");
    }
    bytes.set(value, n);
    n += value.length;
  }
  if (n !== size || String.fromCharCode(...bytes.subarray(4, 8)) !== "ftyp") throw Error("invalid mp4");
  return bytes;
}
