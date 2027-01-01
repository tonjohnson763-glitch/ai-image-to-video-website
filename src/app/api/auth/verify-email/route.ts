import { privateApi } from "@/lib/private-api";
// POST /api/auth/verify-email：消费验证 token（GET 不消费，防扫描器）。无效统一 400。
import { NextRequest, NextResponse } from "next/server";
import { completeRegistration, normalizeEmail, verifyEmailToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof body?.code === "string" && typeof body.password === "string") {
    const ok = await completeRegistration(normalizeEmail(body.email), body.password, body.code);
    return ok ? NextResponse.json({ ok: true, message: "注册成功，请重新登录" })
      : NextResponse.json({ error: "验证码错误、已过期或尝试次数过多，请重新获取" }, { status: 400 });
  }
  const r = await verifyEmailToken(String(body.token ?? ""));
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, message: "邮箱验证成功，请登录" });
}

export const POST = privateApi(handlePOST);
