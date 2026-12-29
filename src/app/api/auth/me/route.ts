import { manualPaymentEnabled } from "@/lib/manual-payment";
import { privateApi } from "@/lib/private-api";
// GET /api/auth/me：当前登录用户；未登录返回 { user: null }。
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  return NextResponse.json({ user, manualPaymentEnabled: manualPaymentEnabled() });
}

export const GET = privateApi(handleGET);
