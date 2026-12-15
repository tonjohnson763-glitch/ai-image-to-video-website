// /api/admin：后台数据与操作。请求头 x-admin-secret 校验 env ADMIN_SECRET。
// 未配置口令返回 503 configured:false，不暴露数据；口令错误 401。
import { NextResponse } from "next/server";
import { adminAction, adminLists, adminOverview, checkAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

function guard(req: Request): NextResponse | null {
  const r = checkAdmin(req);
  if (r === "unconfigured") {
    return NextResponse.json(
      { configured: false, error: "后台未配置：请在 Cloudflare Secret 添加 ADMIN_SECRET 后重新部署" },
      { status: 503 },
    );
  }
  if (!r) return NextResponse.json({ error: "口令错误" }, { status: 401 });
  return null;
}

export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  return NextResponse.json({
    configured: true,
    overview: await adminOverview(),
    ...(await adminLists()),
  });
}

export async function POST(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) as Record<string, unknown>; } catch { /* 空 body */ }
  const result = await adminAction(body);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
