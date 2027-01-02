// 真首尾帧双图支持判定：依据 EVA 公开定价描述逐模型核对
// (2026-12-28 经香港节点 curl eveapis.com/api/pricing)。
// 描述明示「首尾帧 / first_frame+last_frame」才算支持；明示不支持、
// 仅首帧、或未提及的一律不支持（如 muse-video-2.0、pixverse-v7、
// magi-2、线路 D 按次、happywan-request-line-p）。
export const FIRST_LAST_FRAME_UPSTREAMS = new Set([
  "grok-imagine-video-1.5",
  "grok-imagine-video-1.5-xai",
  "h3-keyframes",
  "h3-video-frames",
  "happywan",
  "happywan-720p",
  "happywan-prime",
  "kling-4-5-second-line-l",
  "kling-4.5-preview",
  "kling-4.5-preview-A",
  "muse-video-10s",
  "muse-video-20s",
  "muse-video-30s",
  "muse-video-40s",
  "muse-video-50s",
  "muse-video-60s",
  "muse-video-v2-720p",
  "muse-video-v2-1080p",
  "seedance-2-0-fast-second-line-j",
  "seedance-2-0-fast-second-line-l",
  "seedance-2-0-fast-second-line-v",
  "seedance-2-0-mini-second-line-v",
  "seedance-2-0-second-line-j",
  "seedance-2-0-second-line-l",
  "seedance-2-0-second-line-v",
  "seedance-2-5-flash-second-line-j",
  "seedance-2-5-flash-second-line-v",
  "seedance-2-5-request-line-p",
  "seedance-2-5-second-line-j",
  "seedance-2-5-second-line-l",
  "seedance-2-5-second-line-v",
  "seedance-2-6-flash-request-line-l",
  "seedance-2-6-flash-second-line-j",
  "seedance-2-6-flash-second-line-js",
  "seedance-2-6-flash-second-line-l",
  "seedance-2-6-flash-second-line-v",
  "seedance-2-6-request-line-p",
  "seedance-2-6-second-line-j",
  "seedance-2-6-second-line-l",
  "seedance-2-6-second-line-v",
  "veo3.1-lite",
  "veo3.1-lite-hd",
  "wan3.0-video",
  "wan3.0-video-prime",
  "doubao-seedance-2-0-260128",
  "doubao-seedance-2-0-fast-260128",
  "doubao-seedance-2-0-mini-260615",
  "doubao-seedance-2-5-260628",
  "doubao-seedance-2-5-flash-261115",
  "doubao-seedance-2-6-261215",
  "doubao-seedance-2-6-flash-261215",
  "seedance-2-0-token-720p-1080p",
  "seedance-2-0-fast-token-720p",
  "seedance-2-0-mini-token-720p",
  "seedance-2-5-token-720p-1080p",
  "happy-wan-pro",
  "kling-4.5-preview-J",
  "magi-2.5-request",
  "magi-2.5-video",
  "muse-video-2-official",
  "seedance-2.0-fast",
  "seedance-2.0-mini",
]);
// 描述明示可独立传尾帧的模型（其余单传尾帧拒绝）。
export const INDEPENDENT_LAST_FRAME_UPSTREAMS = new Set(["kling-4.5-preview-A"]);
export function supportsFirstLastFrame(upstream?: string | null): boolean {
  return Boolean(upstream && FIRST_LAST_FRAME_UPSTREAMS.has(upstream));
}
export function allowsIndependentLastFrame(upstream?: string | null): boolean {
  return Boolean(upstream && INDEPENDENT_LAST_FRAME_UPSTREAMS.has(upstream));
}
// 返回错误文案或 null。hasFirst/hasLast 为本次提交是否带首/尾帧图。
export function firstLastFrameError(
  upstream: string | null | undefined, hasFirst: boolean, hasLast: boolean,
): string | null {
  if (!hasLast) return null;
  if (!supportsFirstLastFrame(upstream))
    return "该模型不支持首尾帧双图输入，请移除尾帧图或切换支持的模型";
  if (!hasFirst && !allowsIndependentLastFrame(upstream))
    return "首尾帧须同时上传首帧与尾帧，不能只传尾帧";
  return null;
}
