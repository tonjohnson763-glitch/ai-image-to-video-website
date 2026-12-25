import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";
import { bindings, wanReady } from "@/lib/paid-env";
import { VIDEO_MODELS, IMAGE_MODELS } from "@/lib/models";
import { hasDatabase } from "@/lib/db";
import { isMjConfigured } from "@/lib/mj";
import { isDeepSeekConfigured } from "@/lib/deepseek";
import { xpivotRealEnabled } from "@/lib/xpivot";
import { getCurrentUser } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";

// 模式取决于运行时环境变量，不能在构建时静态预渲染，否则部署后加密钥也不生效。
export const dynamic = "force-dynamic";

async function handleGET(req: Request) {
  const db = (await wanReady()) && bindings()?.DB;
  const prices = db
    ? (
        await db
          .prepare(
            "SELECT resolution,credits FROM model_prices WHERE model='happywan' AND duration=5 AND (SELECT paused FROM wan_health WHERE id=1)=0",
          )
          .bind()
          .all<{ resolution: string; credits: number }>()
      ).results
    : [];
  const quotes = Object.fromEntries(prices.map((row) => [row.resolution, row.credits]));
  const user = await getCurrentUser(req).catch(() => null);
  const access = paidAccessAllowed(user);
  const ready = Boolean(quotes["480P"] && quotes["720P"]) && access;
  return NextResponse.json({
    mode: ready ? "bailian" : "mock",
    label: ready ? "HappyWan · 5 秒" : "演示模式",
    providers: {
      seedance: false,
      apimodels: false,
      kling: false,
      wan: ready,
      bailian: ready,
      xpivot: xpivotRealEnabled() && access,
      mj: isMjConfigured(),
      deepseek: isDeepSeekConfigured(),
    },
    database: await hasDatabase(),
    videoModels: VIDEO_MODELS.map((model) =>
      model.provider === "wan" && ready
        ? { ...model, credits5s: quotes[model.id === "happywan480" ? "480P" : "720P"] }
        : model,
    ),
    imageModels: IMAGE_MODELS,
  });
}

export const GET = privateApi(handleGET);
