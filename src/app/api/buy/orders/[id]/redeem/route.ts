import {touchActivity} from '@/lib/activity';
import { privateApi } from "@/lib/private-api";
import { disabled } from "@/lib/ownership";
import type { NextRequest } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { publicOrder, redeemOrder } from "@/lib/purchase-orders";

// POST /api/buy/orders/[id]/redeem：订单绑定兑换码一键兑换（仅本人，
// 重复提交返回原结果不重复加分）。
async function handlePOST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(req);
  const gate = requireVerified(user);
  if (gate || !user) return Response.json({ error: gate?.error }, { status: gate?.status ?? 401 });
  if (await disabled(user)) return Response.json({ error: "账号已禁用" }, { status: 403 });
  const db = await getDb();
  if (!db) return Response.json({ error: "购买暂不可用" }, { status: 503 });
  const { id } = await ctx.params;
  const result = await redeemOrder(db as never, user.id, id).catch(
    () => ({ error: "兑换失败，请重试", status: 503 }) as const,
  );
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  await touchActivity(user.id);
  return Response.json({ amount: result.amount, order: publicOrder(result.order) });
}

export const POST = privateApi(handlePOST);
