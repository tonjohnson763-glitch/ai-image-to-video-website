// POST /api/auth/register：邮箱+密码注册，成功自动登录（下发会话 cookie）。
import { NextRequest, NextResponse } from "next/server";
import {
  createSession, isValidEmail, normalizeEmail, registerUser, sessionCookieHeader,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
    const email = normalizeEmail(body.email);
    const password = String(body.password ?? "");
    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "请输入正确的邮箱地址" }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "密码至少 8 位" }, { status: 400 });
    }
    if (password.length > 128) {
      return NextResponse.json({ error: "密码太长了，请控制在 128 位以内" }, { status: 400 });
    }
    const result = await registerUser(email, password);
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    const token = await createSession(result.user.id);
    const res = NextResponse.json({ user: result.user });
    if (token) res.headers.set("Set-Cookie", sessionCookieHeader(token));
    return res;
  } catch (e) {
    console.error("POST /api/auth/register 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}
