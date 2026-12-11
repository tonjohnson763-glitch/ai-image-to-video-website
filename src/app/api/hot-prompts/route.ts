// GET /api/hot-prompts：热门提示词栏数据。
// 优先读数据库（Cloudflare D1 或 Docker 本地 SQLite 的 hot_prompts 表），无数据库/空表/出错时返回静态兜底。
// 来源：GitHub apimodels/muse-video-prompts，标题/分类 CC BY 4.0 署名 apimodels.app，
// 提示词归原作者，商用前需核对原帖；每条带 author 与 sourceUrl 供 UI 展示。
// 返回：{ source: "d1" | "sqlite" | "fallback", items: HotPrompt[] }

import { NextResponse } from "next/server";
import { getDatabaseKind, listHotPrompts } from "@/lib/db";
import { HOT_PROMPTS_FALLBACK } from "@/lib/hot-prompts";

export const dynamic = "force-dynamic";

export async function GET() {
  const fromDb = await listHotPrompts();
  if (fromDb && fromDb.length > 0) {
    return NextResponse.json({ source: (await getDatabaseKind()) ?? "fallback", items: fromDb });
  }
  return NextResponse.json({ source: "fallback", items: HOT_PROMPTS_FALLBACK });
}
