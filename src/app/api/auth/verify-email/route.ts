import { privateApi } from "@/lib/private-api";
// POST /api/auth/verify-email：消费验证 token（GET 不消费，防扫描器）。无效统一 400。
import { NextRequest, NextResponse } from "next/server";
import { verifyEmailToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const r = await verifyEmailToken(String(body.token ?? ""));
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, message: "邮箱验证成功，请登录" });
}

export const POST = privateApi(handlePOST);
