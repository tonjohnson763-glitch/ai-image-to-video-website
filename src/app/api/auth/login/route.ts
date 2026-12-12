// POST /api/auth/login：邮箱+密码登录，失败统一提示，不泄露邮箱是否存在。
import { NextRequest, NextResponse } from "next/server";
import {
  createSession, isValidEmail, loginUser, normalizeEmail, sessionCookieHeader,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
    const email = normalizeEmail(body.email);
    const password = String(body.password ?? "");
    if (!isValidEmail(email) || !password) {
      return NextResponse.json({ error: "邮箱或密码错误" }, { status: 401 });
    }
    const result = await loginUser(email, password);
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    const token = await createSession(result.user.id);
    const res = NextResponse.json({ user: result.user });
    if (token) res.headers.set("Set-Cookie", sessionCookieHeader(token));
    return res;
  } catch (e) {
    console.error("POST /api/auth/login 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}
