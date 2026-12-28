import { privateApi } from "@/lib/private-api";
import type { NextRequest } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { claimOrder, publicOrder } from "@/lib/purchase-orders";

// POST /api/buy/orders/[id]/claim：「我已付款，提交核实」。
// 只登记流水尾号待管理员核官方账单，不改余额、不标已到账。
async function handlePOST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(req);
  const gate = requireVerified(user);
  if (gate || !user) return Response.json({ error: gate?.error }, { status: gate?.status ?? 401 });
  const db = await getDb();
  if (!db) return Response.json({ error: "购买暂不可用" }, { status: 503 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const result = await claimOrder(db as never, user.id, id, String(body?.tail ?? "").trim()).catch(
    () => ({ error: "提交失败，请重试", status: 503 }) as const,
  );
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ order: publicOrder(result.order) });
}

export const POST = privateApi(handlePOST);
