import { privateApi } from "@/lib/private-api";
// POST /api/auth/register：统一 202 防枚举，不自动登录；验证邮件入队（无发信密钥时待发）。
import { NextRequest, NextResponse } from "next/server";
import { isValidEmail, normalizeEmail, qqEmailHint, registerUser, verifyTurnstile } from "@/lib/auth";

export const dynamic = "force-dynamic";

const ACCEPTED = { ok: true, delivery: "accepted", message: "注册请求已受理，尚未确认邮件服务商接收。" };

async function handlePOST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    const password = String(body.password ?? "");
    if (!isValidEmail(email)) return NextResponse.json({ error: qqEmailHint(email) ?? "请输入正确的邮箱地址（支持 QQ 邮箱，如 123456@qq.com）" }, { status: 400 });
    if (password.length < 8) return NextResponse.json({ error: "密码至少 8 位" }, { status: 400 });
    if (password.length > 128) return NextResponse.json({ error: "密码太长了，请控制在 128 位以内" }, { status: 400 });
    if (!(await verifyTurnstile(req, body.turnstileToken))) {
      return NextResponse.json({ error: "人机验证未通过，请重试" }, { status: 400 });
    }
    const r = await registerUser(email, password);
    if (r.status === 503) return NextResponse.json({ error: "账号服务暂不可用，请稍后重试" }, { status: 503 });
    return NextResponse.json(ACCEPTED, { status: 202 });
  } catch (e) {
    console.error("POST /api/auth/register 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}

export const POST = privateApi(handlePOST);
