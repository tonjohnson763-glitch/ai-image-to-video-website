import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, isValidEmail, normalizeEmail, resendVerification, verifyTurnstile } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = normalizeEmail(body.email);
  // Logged-in users resending to their own address are exempt from
  // Turnstile: the resend button lives outside the modal, so no widget
  // token exists there and the mail was silently never sent.
  const sessionUser = await getCurrentUser(req).catch(() => null);
  const ownAddress = Boolean(sessionUser && sessionUser.email.toLowerCase() === email);
  const fail = (error: string, status: number) => NextResponse.json({ ok: false, delivery: "failed", error }, { status });
  if (!isValidEmail(email)) return fail("请填写有效邮箱", 400);
  if (!(ownAddress || (await verifyTurnstile(req, body.turnstileToken)))) {
    return fail("请重新完成人机验证", 403);
  }
  const result = await resendVerification(email).catch(() => "failed");
  switch (result) {
    case "verified": return NextResponse.json({ ok: true, message: "该邮箱已验证成功，无需再次发送验证码" });
    case "sent": return NextResponse.json({ ok: true, delivery: "provider", message: "邮件服务商已接收验证码邮件，请检查收件箱和垃圾箱" });
    case "unknown": return NextResponse.json({ ok: true, message: "请先提交注册，再申请验证码" }, { status: 202 });
    case "cooldown": return fail("两次发送需间隔 60 秒，请稍后重试", 429);
    case "limited": return fail("已达到发送上限（每小时 3 封，每天 6 封），请稍后重试", 429);
    case "pending_no_key": return NextResponse.json({ ok: false, delivery: "queued", error: "邮件已排队，发送服务暂不可用，请联系管理员" }, { status: 503 });
    default: return fail("验证码发送失败，请稍后重试或联系管理员", 503);
  }
}

export const POST = privateApi(handlePOST);
