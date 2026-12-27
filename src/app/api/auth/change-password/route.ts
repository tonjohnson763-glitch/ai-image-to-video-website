import { privateApi } from "@/lib/private-api";
// POST /api/auth/change-password：登录态改密，成功吊销全部会话（含当前），不自动登录。
import { NextRequest, NextResponse } from "next/server";
import { changePassword, clearCookieHeader, getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const newPassword = String(body.newPassword ?? "");
  if (newPassword.length < 8) return NextResponse.json({ error: "新密码至少 8 位" }, { status: 400 });
  if (newPassword.length > 128) return NextResponse.json({ error: "新密码太长了，请控制在 128 位以内" }, { status: 400 });
  const r = await changePassword(user.id, String(body.currentPassword ?? ""), newPassword);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  const res = NextResponse.json({ ok: true, message: "密码已修改，全部设备已退出登录，请用新密码重新登录" });
  res.headers.set("Set-Cookie", clearCookieHeader());
  return res;
}

export const POST = privateApi(handlePOST);
