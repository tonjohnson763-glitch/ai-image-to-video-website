// GET /api/hot-prompts：热门提示词栏数据。
// 访问时先做实时同步检查：距上次从 GitHub apimodels/muse-video-prompts 拉取超过 6 小时
// 才重新拉取并写入 D1 hot_prompts（失败回退现有数据），当前请求返回已有数据或兜底。
// 来源署名：标题/分类 CC BY 4.0 署名 apimodels.app，提示词归原作者，商用前需核对原帖；
// 每条带 author 与 sourceUrl 供 UI 展示。?limit= 可调返回条数（默认 24，最大 205）。

import { after, NextResponse } from "next/server";
import { listHotPrompts } from "@/lib/db";
import { HOT_PROMPTS_FALLBACK } from "@/lib/hot-prompts";
import { syncHotPromptsIfStale } from "@/lib/hot-sync";
import { publicModelId } from "@/lib/public-model";
const pubItems=(items:unknown[])=>items.map((i)=>{const o={...(i as Record<string,unknown>)}; if(typeof o.modelId==="string")o.modelId=publicModelId(o.modelId); delete o.source; return o;});

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const raw = Number(new URL(request.url).searchParams.get("limit"));
  const limit = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 205) : 24;
  const [fromDb, sync] = await Promise.all([
    listHotPrompts(limit),
    syncHotPromptsIfStale(false, after),
  ]);
  if (fromDb && fromDb.length > 0) {
    return NextResponse.json({
      items: pubItems(fromDb),
      sync: { total: sync.total, lastSyncAt: sync.lastSyncAt },
    });
  }
  return NextResponse.json({
    items: pubItems(HOT_PROMPTS_FALLBACK),
    sync: { total: sync.total, lastSyncAt: sync.lastSyncAt },
  });
}
