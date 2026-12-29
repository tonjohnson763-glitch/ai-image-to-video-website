import { manualPaymentEnabled } from "@/lib/manual-payment";
import { privateApi } from "@/lib/private-api";
import { disabled } from "@/lib/ownership";
import type { NextRequest } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createOrder, listUserOrders, publicOrder } from "@/lib/purchase-orders";

// POST /api/buy/orders：登录+邮箱已验证才可下单，幂等 requestId，
// 金额/积分由服务端档位决定，30 分钟付款期限。
async function handlePOST(req: NextRequest) {
  if (!manualPaymentEnabled()) {
    return Response.json({ code: "PURCHASE_CLOSED", error: "积分购买暂未开放" }, { status: 503 });
  }
  const user = await getCurrentUser(req);
  const gate = requireVerified(user);
  if (gate || !user) return Response.json({ error: gate?.error }, { status: gate?.status ?? 401 });
  if (await disabled(user)) return Response.json({ error: "账号已禁用" }, { status: 403 });
  const db = await getDb();
  if (!db) return Response.json({ error: "购买暂不可用" }, { status: 503 });
  const body = await req.json().catch(() => null);
  const result = await createOrder(
    db as never,
    user.id,
    String(body?.packageId ?? ""),
    String(body?.requestId ?? ""),
  ).catch(() => ({ error: "购买暂不可用", status: 503 }) as const);
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ order: publicOrder(result.order) });
}

// GET /api/buy/orders：本人订单列表。
async function handleGET(req: NextRequest) {
  const user = await getCurrentUser(req);
  if (!user) return Response.json({ error: "请先登录" }, { status: 401 });
  const db = await getDb();
  if (!db) return Response.json({ error: "购买暂不可用" }, { status: 503 });
  const orders = await listUserOrders(db as never, user.id).catch(() => []);
  return Response.json({ orders: orders.map(publicOrder) });
}

export const POST = privateApi(handlePOST);
export const GET = privateApi(handleGET);
