import type { NextRequest } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { bindings } from "@/lib/paid-env";
import { redeem } from "@/lib/paid";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser(req);
  const gate = requireVerified(user);
  if (gate || !user) return Response.json({ error: gate?.error }, { status: gate?.status ?? 401 });
  const env = bindings();
  if (!env) return Response.json({ error: "兑换尚未开放" }, { status: 503 });
  const allowed = await env.DB.prepare(
    `INSERT INTO redemption_limits VALUES(?,unixepoch()/60,1)
    ON CONFLICT(user_id) DO UPDATE SET minute=excluded.minute,
    attempts=CASE WHEN minute=excluded.minute THEN attempts+1 ELSE 1 END
    WHERE minute<>excluded.minute OR attempts<10 RETURNING attempts`,
  )
    .bind(user.id)
    .first();
  if (!allowed) return Response.json({ error: "兑换过于频繁，请稍后重试" }, { status: 429 });
  const code = (await req.json().catch(() => null))?.code;
  if (typeof code === "string" && code.length <= 128 && code.trim()) {
    const result = await redeem(env.DB, user.id, code.trim());
    if (result) return Response.json(result);
  }
  return Response.json({ error: "兑换码无效或已使用" }, { status: 400 });
}
