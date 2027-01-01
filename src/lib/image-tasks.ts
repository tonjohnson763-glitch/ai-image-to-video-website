// MJ 出图任务的共享逻辑：演示占位图 + 任务对象构造。
// 无 BEATAPI_API_KEY 时走演示模式：返回 4 张本地 SVG 占位图并明确标注，
// 不调外部接口、不花钱；配了密钥后走 BeatAPI 真实 MJ V8.2。

import type { ImageTask } from "@/lib/db";

export function demoImages(prompt: string, aspect: string, count = 4): string[] {
  const [w, h] = aspect === "9:16" ? [540, 960] : aspect === "1:1" ? [800, 800] : [960, 540];
  const text = prompt.slice(0, 40).replace(/[<>&"]/g, "");
  const hues: [string, string][] = [
    ["#2a2118", "#0f2a2e"], ["#241a2e", "#3a1f1f"],
    ["#12261c", "#2a2118"], ["#1c2333", "#33241a"],
  ];
  return Array.from({ length: count }, (_, i) => {
    const [c1, c2] = hues[i % hues.length];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * (0.3 + i * 0.15)}" cy="${h * 0.3}" r="${w * 0.16}" fill="#e8b34b" opacity="0.85"/><text x="40" y="${h - 130}" fill="#f5efe6" font-size="34" font-family="sans-serif">${i + 1} / ${count}</text><text x="40" y="${h - 90}" fill="#f5efe6" font-size="30" font-family="sans-serif">${text}</text><text x="40" y="${h - 45}" fill="#e8b34b" font-size="22" font-family="sans-serif">演示占位图 · 非 AI 生成</text></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
}

export function newImageTask(partial: Partial<ImageTask> & { prompt: string }): ImageTask {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    aspect: "9:16", speed: "relax", action: "generate",
    sourceTaskId: null, sourceIndex: null, mode: "mock", status: "queued",
    providerTaskId: null, images: [], error: null, userId: null,
    createdAt: now, updatedAt: now, ...partial,
  };
}

export function publicImageTask(t: ImageTask) {
  return {
    id: t.id, prompt: t.prompt, aspect: t.aspect, speed: t.speed === "eva" ? "model" : t.speed,
    action: t.action, mode: t.mode === "mock" ? "mock" : "real",
    status: (t.status === "generating" || t.status === "claimed") ? "processing" : t.status,
    images: t.images.map((img, i) => img.startsWith("b2:")
      ? `/api/image/download/${encodeURIComponent(t.id)}?index=${i}` : img), error: t.error, createdAt: t.createdAt,
    demo: t.mode === "mock",
  };
}
