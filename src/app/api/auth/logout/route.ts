import { privateApi } from "@/lib/private-api";
// POST /api/auth/logout：删除服务端会话并清除 cookie。
import { NextRequest, NextResponse } from "next/server";
import { clearCookieHeader, destroySession, readSessionToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  await destroySession(readSessionToken(req)).catch(() => {});
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", clearCookieHeader());
  return res;
}

export const POST = privateApi(handlePOST);
