import { privateApi } from "@/lib/private-api";
// POST /api/auth/reset-password：消费重置 token 设新密码，吊销全部会话，不自动登录。
import { NextRequest, NextResponse } from "next/server";
import { clearCookieHeader, resetPasswordWithToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const password = String(body.password ?? "");
  if (password.length < 8) return NextResponse.json({ error: "密码至少 8 位" }, { status: 400 });
  if (password.length > 128) return NextResponse.json({ error: "密码太长了，请控制在 128 位以内" }, { status: 400 });
  const r = await resetPasswordWithToken(String(body.token ?? ""), password);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  const res = NextResponse.json({ ok: true, message: "密码已重置，全部设备已退出登录，请用新密码登录" });
  res.headers.set("Set-Cookie", clearCookieHeader());
  return res;
}

export const POST = privateApi(handlePOST);
