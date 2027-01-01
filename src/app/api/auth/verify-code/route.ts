import { privateApi } from "@/lib/private-api";
// POST /api/auth/verify-code：输入邮箱验证码完成注册，成功后重新登录。
import { NextRequest, NextResponse } from "next/server";
import { clientIp, isValidEmail, normalizeEmail, verifyEmailCode } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = normalizeEmail(body.email);
  const code = String(body.code ?? "").trim();
  if (!isValidEmail(email)) {
    return NextResponse.json({ error: "验证码错误或已过期，请重新获取" }, { status: 400 });
  }
  const r = await verifyEmailCode(email, code, clientIp(req));
  if ("error" in r) {
    const res = NextResponse.json({ error: r.error }, { status: r.status });
    if (r.retryAfterSec) res.headers.set("Retry-After", String(r.retryAfterSec));
    return res;
  }
  return NextResponse.json({ ok: true, message: "注册完成，请重新登录账号" });
}

export const POST = privateApi(handlePOST);
