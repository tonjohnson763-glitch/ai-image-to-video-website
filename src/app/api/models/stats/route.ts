import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { statsDto } from "@/lib/quote-display";
import { publicModelId } from "@/lib/public-model";
export const dynamic = "force-dynamic";
// P0:本站近24小时订单成功率。只读聚合现有终态，阈值防小样本失真；
// 统计失败降级不阻断生成。窗口按创建时间近似（终态时间列待PR3影子采集）。
export async function GET(req: Request) {
  const scope = new URL(req.url).searchParams.get("scope") ?? "all";
  if (!["video", "image", "llm", "all"].includes(scope))
    return NextResponse.json({ error: "scope 无效" }, { status: 400 });
  const db = await getDb().catch(() => null);
  if (!db) return NextResponse.json({ error: "统计暂不可用" }, { status: 503 });
  const sinceSec = Math.floor(Date.now() / 1000) - 86400;
  const sinceIso = new Date(sinceSec * 1000).toISOString();
  const items: unknown[] = [];
  try {
    if (scope === "video" || scope === "all") {
      const r = await db.prepare(
        `SELECT model_id, SUM(CASE WHEN state='completed' THEN 1 ELSE 0 END) s,
                SUM(CASE WHEN state IN ('failed','provider_failed') THEN 1 ELSE 0 END) f
         FROM wan_jobs WHERE provider='eva' AND created>=? GROUP BY model_id`).bind(sinceSec).all();
      for (const row of (r.results ?? []) as Record<string, unknown>[])
        items.push({ modelId: publicModelId(String(row.model_id)), business: "video", ...statsDto(Number(row.s ?? 0), Number(row.f ?? 0)) });
    }
    if (scope !== "video") {
      const biz = scope === "all" ? ["image", "llm"] : [scope];
      for (const b of biz) {
        const r = await db.prepare(
          `SELECT model_id, SUM(CASE WHEN state='succeeded' THEN 1 ELSE 0 END) s,
                  SUM(CASE WHEN state='failed_refunded' THEN 1 ELSE 0 END) f
           FROM eva_calls WHERE business=? AND created_at>=? GROUP BY model_id`).bind(b, sinceIso).all();
        for (const row of (r.results ?? []) as Record<string, unknown>[])
          items.push({ modelId: publicModelId(String(row.model_id)), business: b, ...statsDto(Number(row.s ?? 0), Number(row.f ?? 0)) });
      }
    }
  } catch { return NextResponse.json({ error: "统计暂不可用" }, { status: 503 }); }
  return NextResponse.json({ windowSeconds: 86400, asOf: new Date().toISOString(), items });
}
