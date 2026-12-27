import { privateApi } from "@/lib/private-api";
// POST /api/auth/forgot-password：统一 202 防枚举。
import { NextRequest, NextResponse } from "next/server";
import { isValidEmail, normalizeEmail, requestPasswordReset, verifyTurnstile } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const email = normalizeEmail(body.email);
  if (isValidEmail(email) && (await verifyTurnstile(req, body.turnstileToken))) {
    await requestPasswordReset(email).catch(() => {});
  }
  return NextResponse.json(
    { ok: true, message: "如果该邮箱已注册，重置邮件已发送（或待发），15 分钟内有效" },
    { status: 202 },
  );
}

export const POST = privateApi(handlePOST);
