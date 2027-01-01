import { privateApi } from "@/lib/private-api";
// POST /api/auth/resend-verification：重发验证码（冷却60s/3封小时/6封天）。
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, isValidEmail, normalizeEmail, registerUser, verifyTurnstile } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = normalizeEmail(body.email);
  // Logged-in users resending to their own address are exempt from
  // Turnstile: the resend button lives outside the modal, so no widget
  // token exists there and the mail was silently never sent.
  const sessionUser = await getCurrentUser(req).catch(() => null);
  const ownAddress = Boolean(sessionUser && sessionUser.email.toLowerCase() === email);
  if (!isValidEmail(email)) return NextResponse.json({ error: "请输入正确的邮箱地址" }, { status: 400 });
  if (!(ownAddress || (await verifyTurnstile(req, body.turnstileToken))))
    return NextResponse.json({ error: "请重新完成人机验证" }, { status: 400 });
  const { status } = await registerUser(email).catch(() => ({ status: 503 }));
  if (status === 429) return NextResponse.json({ error: "请间隔 60 秒，每小时最多 3 封，每天最多 6 封" }, { status });
  if (status !== 202) return NextResponse.json({ error: "验证码发送失败，请稍后重试" }, { status });
  return NextResponse.json({ ok: true, message: "若邮箱可注册，请查收最新验证码，10 分钟内有效" }, { status });
}

export const POST = privateApi(handlePOST);
