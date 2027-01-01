import { privateApi } from "@/lib/private-api";
// POST /api/auth/register：统一 202 防枚举，不自动登录；验证邮件入队（无发信密钥时待发）。
import { NextRequest, NextResponse } from "next/server";
import { isValidEmail, normalizeEmail, qqEmailHint, registerUser, verifyTurnstile } from "@/lib/auth";

export const dynamic = "force-dynamic";

const ACCEPTED = { ok: true, message: "如果该邮箱可以注册，验证邮件已发送（或待发），请查收后验证再登录使用付费功能" };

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
    if (r.state === "verified") {
      return NextResponse.json({ ok: true, state: "verified", message: "\u8be5\u90ae\u7bb1\u5df2\u9a8c\u8bc1\u6210\u529f\uff0c\u65e0\u9700\u518d\u6b21\u53d1\u9001\u9a8c\u8bc1\u7801\uff0c\u8bf7\u76f4\u63a5\u767b\u5f55" }, { status: 200 });
    }
    if (r.state === "cooldown" || r.state === "limited" || r.state === "pending_no_key" || r.state === "failed") {
      const message = r.state === "cooldown"
        ? "\u9a8c\u8bc1\u7801\u53d1\u9001\u592a\u9891\u7e41\uff0c\u8bf7 60 \u79d2\u540e\u518d\u8bd5\uff1b\u5df2\u6536\u5230\u7684\u9a8c\u8bc1\u7801\u4ecd\u53ef\u4f7f\u7528"
        : r.state === "limited"
          ? "\u5df2\u8fbe\u5230\u53d1\u9001\u4e0a\u9650\uff08\u6bcf\u5c0f\u65f6 3 \u5c01\uff0c\u6bcf\u5929 6 \u5c01\uff09\uff0c\u8bf7\u7a0d\u540e\u518d\u8bd5\uff1b\u5df2\u6536\u5230\u7684\u9a8c\u8bc1\u7801\u4ecd\u53ef\u4f7f\u7528"
          : "\u90ae\u4ef6\u6392\u961f\u4e2d\uff0c\u53d1\u9001\u670d\u52a1\u6682\u4e0d\u53ef\u7528\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5\u6216\u8054\u7cfb\u7ba1\u7406\u5458";
      return NextResponse.json({ ok: true, state: r.state, message }, { status: 202 });
    }
    if (r.status === 503) return NextResponse.json({ error: "账号服务暂不可用，请稍后重试" }, { status: 503 });
    return NextResponse.json({ ...ACCEPTED, state: r.state || "sent" }, { status: 202 });
  } catch (e) {
    console.error("POST /api/auth/register 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}

export const POST = privateApi(handlePOST);
