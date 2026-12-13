// GET /api/mode：告诉前端当前是演示模式还是真实 Kling 模式。
// 返回：{ mode: "mock" | "kling", model, tier, klingMode, resolution, sound, label }
// label 例：Kling 3.0 Standard · 720p · 有音频（真实模式配置目标；
// mock 模式下也返回同一配置目标，但 mode=mock 表示尚未接密钥、不会真生成）。

import { NextResponse } from "next/server";
import { getKlingConfig, getMode, isKlingConfigured } from "@/lib/kling";
import { isSeedanceConfigured } from "@/lib/seedance";
import { isApimodelsConfigured } from "@/lib/apimodels";
import { isBailianConfigured } from "@/lib/bailian";
import { VIDEO_MODELS, IMAGE_MODELS } from "@/lib/models";
import { hasDatabase } from "@/lib/db";
import { isMjConfigured } from "@/lib/mj";
import { isDeepSeekConfigured } from "@/lib/deepseek";

// 模式取决于运行时环境变量，不能在构建时静态预渲染，否则部署后加密钥也不生效。
export const dynamic = "force-dynamic";

export async function GET() {
  const c = getKlingConfig();
  const modelLabel = c.model === "kling-v3" ? "Kling 3.0" : `Kling ${c.model}`;
  const tierLabel = c.tier === "std" ? "Standard" : c.tier;
  const soundLabel = c.sound === "on" ? "有音频" : "无音频";
  return NextResponse.json({
    mode: getMode(),
    model: c.model,
    tier: c.tier,
    klingMode: c.tier,
    resolution: c.resolution,
    sound: c.sound,
    label: `${modelLabel} ${tierLabel} · ${c.resolution} · ${soundLabel}`,
    providers: { seedance: isSeedanceConfigured() || isApimodelsConfigured(), apimodels: isApimodelsConfigured(), kling: isKlingConfigured(), wan: isBailianConfigured(), bailian: isBailianConfigured(), mj: isMjConfigured(), deepseek: isDeepSeekConfigured() },
    database: await hasDatabase(),
    videoModels: VIDEO_MODELS, imageModels: IMAGE_MODELS,
  });
}
