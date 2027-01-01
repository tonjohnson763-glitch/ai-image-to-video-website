import { privateApi } from "@/lib/private-api";
// POST /api/auth/delete-account：登录态+密码确认注销，删个人数据、清 cookie，流水审计保留。
import { NextRequest, NextResponse } from "next/server";
import { clearCookieHeader, deleteAccount, getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const password = String(body.password ?? "");
  if (!password) return NextResponse.json({ error: "请输入密码确认注销" }, { status: 400 });
  const r = await deleteAccount(user.id, password);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  const res = NextResponse.json({ ok: true, message: "账号已注销，个人数据已删除" });
  res.headers.set("Set-Cookie", clearCookieHeader());
  return res;
}

export const POST = privateApi(handlePOST);
