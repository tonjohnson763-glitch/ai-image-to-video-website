import { privateApi } from "@/lib/private-api";
import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getOrder, publicOrder } from "@/lib/purchase-orders";

// GET /api/buy/orders/[id]：仅本人可查。
async function handleGET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(req);
  if (!user) return Response.json({ error: "请先登录" }, { status: 401 });
  const db = await getDb();
  if (!db) return Response.json({ error: "购买暂不可用" }, { status: 503 });
  const { id } = await ctx.params;
  const order = await getOrder(db as never, user.id, id).catch(() => null);
  if (!order) return Response.json({ error: "订单不存在" }, { status: 404 });
  return Response.json({ order: publicOrder(order) });
}

export const GET = privateApi(handleGET);
