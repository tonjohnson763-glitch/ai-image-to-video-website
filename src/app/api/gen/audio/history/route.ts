import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { bindings } from "@/lib/paid-env";
import { privateApi } from "@/lib/private-api";
import { audioItem, historySql } from "@/lib/audio-history";

export const dynamic = "force-dynamic";

export const GET = privateApi(async (req: NextRequest) => {
  const user = await getCurrentUser(req);
  if (!user) return Response.json({ error: "请先登录" }, { status: 401 });
  const page = Number(req.nextUrl.searchParams.get("page") ?? 0);
  if (!Number.isSafeInteger(page * 10) || !Number.isInteger(page) || page < 0)
    return Response.json({ error: "页码无效" }, { status: 400 });
  const db = bindings()?.DB;
  if (!db) return Response.json({ error: "服务暂不可用" }, { status: 503 });
  const { results } = await db.prepare(historySql).bind(user.id, page * 10).all<Record<string, unknown>>();
  return Response.json({
    userId: user.id, email: user.email, credits: user.credits,
    items: results.slice(0, 10).map(audioItem), more: results.length > 10,
  });
});
