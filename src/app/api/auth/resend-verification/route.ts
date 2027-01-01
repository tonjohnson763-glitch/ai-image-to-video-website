import { privateApi } from "@/lib/private-api";
// POST /api/auth/resend-verification：统一 202 防枚举（冷却60s/3封小时/6封天在服务端静默执行）。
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
  if (isValidEmail(email) && (ownAddress || (await verifyTurnstile(req, body.turnstileToken)))) {
    await resendVerification(email).catch(() => {});
  }
  return NextResponse.json(
    { ok: true, message: "如果该邮箱待验证，验证邮件已发送（或待发），请查收；没收到请看垃圾箱/广告邮件" },
    { status: 202 },
  );
}

export const POST = privateApi(handlePOST);
