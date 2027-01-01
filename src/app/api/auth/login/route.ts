import { privateApi } from "@/lib/private-api";
// POST /api/auth/login：统一 401 防枚举 + D1 登录限流（429 带 Retry-After）。
import { NextRequest, NextResponse } from "next/server";
import {
  clientIp, createSession, isValidEmail, loginUser, normalizeEmail,
  LOGIN_TURNSTILE_AFTER_FAILURES, loginFailureCount,
  sessionCookieHeader, verifyTurnstile,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    const password = String(body.password ?? "");
    if (!isValidEmail(email) || !password) {
      return NextResponse.json({ error: "邮箱或密码错误" }, { status: 401 });
    }
    // 无感优先：正常登录不验，失败多次后才要求人机验证（注册仍必验）。
    const ip = clientIp(req);
    if (await loginFailureCount(ip, email) >= LOGIN_TURNSTILE_AFTER_FAILURES
      && !(await verifyTurnstile(req, body.turnstileToken))) {
      return NextResponse.json(
        { error: "人机验证未通过，请重试", turnstileRequired: true }, { status: 400 });
    }
    const result = await loginUser(email, password, ip);
    if ("error" in result) {
      const turnstileRequired =
        await loginFailureCount(ip, email) >= LOGIN_TURNSTILE_AFTER_FAILURES;
      const res = NextResponse.json(
        { error: result.error, turnstileRequired }, { status: result.status });
      if (result.retryAfterSec) res.headers.set("Retry-After", String(result.retryAfterSec));
      return res;
    }
    const token = await createSession(result.user.id,result.version);
    if (!token) return NextResponse.json({ error: "无法建立会话，请重新登录" }, { status: 401 });
    const res = NextResponse.json({ user: result.user });
    res.headers.set("Set-Cookie", sessionCookieHeader(token));
    return res;
  } catch (e) {
    console.error("POST /api/auth/login 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}

export const POST = privateApi(handlePOST);
