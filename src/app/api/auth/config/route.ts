import { privateApi } from "@/lib/private-api";
// GET /api/auth/config：前端需要的公开配置（Turnstile site key、发信是否已配置）。
import { NextResponse } from "next/server";
import { turnstileSiteKey } from "@/lib/auth";
import { isMailConfigured } from "@/lib/mail";

export const dynamic = "force-dynamic";

async function handleGET() {
  return NextResponse.json({
    turnstileSiteKey: turnstileSiteKey() || null,
    mailConfigured: isMailConfigured(),
  });
}

export const GET = privateApi(handleGET);
