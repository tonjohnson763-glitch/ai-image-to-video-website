// Mock（演示）模式：没有配置 Kling 密钥时使用。
// 不用 setTimeout 后台推进（Cloudflare Workers 请求结束后定时器不可靠），
// 而是按任务创建时间算进度：约 25 秒后完成。状态接口每次被轮询时现算。
// 完成时返回 MDN 的 CC0 公开示例视频（花朵延时）的稳定公开地址，
// 只是占位成片，不是 AI / Kling 生成的视频，页面上会明确标注“演示模式”。
// 用公开地址是因为 public/demo.mp4 是二进制文件，没有进 GitHub 仓库，
// 从 GitHub 导入 Cloudflare 部署时本地文件不存在、会 404。

export const DEMO_VIDEO_URL =
  "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

export const MOCK_DURATION_MS = 25_000;

export function mockState(createdAt: string, nowMs: number = Date.now()): {
  status: "processing" | "completed"; progress: number; videoUrl: string | null;
} {
  const elapsed = Math.max(0, nowMs - new Date(createdAt).getTime());
  if (elapsed >= MOCK_DURATION_MS) {
    return { status: "completed", progress: 100, videoUrl: DEMO_VIDEO_URL };
  }
  // 进度与旧版观感接近：分段推进，最高到 96%，完成才到 100%。
  const progress = Math.min(96, Math.floor((elapsed / MOCK_DURATION_MS) * 100));
  return { status: "processing", progress, videoUrl: null };
}
