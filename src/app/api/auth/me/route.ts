// GET /api/auth/me：当前登录用户；未登录返回 { user: null }。
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  return NextResponse.json({ user });
}
