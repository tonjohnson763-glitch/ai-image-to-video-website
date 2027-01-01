import {touchActivity} from '@/lib/activity';
import { privateApi } from "@/lib/private-api";
import { disabled } from "@/lib/ownership";
import type { NextRequest } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidSchemaReady, resources } from "@/lib/paid-env";
import { digest, redeem } from "@/lib/paid";

async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser(req);
  const gate = requireVerified(user);
  if (gate || !user) return Response.json({ error: gate?.error }, { status: gate?.status ?? 401 });
  const env = resources();
  if (!env.DB || !(await paidSchemaReady(env.DB).catch(() => false)))
    return Response.json({ error: "兑换尚未开放" }, { status: 503 });
  if (await disabled(user)) return Response.json({ error: "账号已禁用" }, { status: 403 });
  const allowed = await env.DB.prepare(
    `INSERT INTO redemption_limits VALUES(?,unixepoch()/60,1)
    ON CONFLICT(user_id) DO UPDATE SET minute=excluded.minute,
    attempts=CASE WHEN minute=excluded.minute THEN attempts+1 ELSE 1 END
    WHERE minute<>excluded.minute OR attempts<5 RETURNING attempts`,
  )
    .bind(user.id)
    .first();
  if (!allowed) return Response.json({ error: "兑换过于频繁，请稍后重试" }, { status: 429 });
  const ip = await digest(req.headers.get("cf-connecting-ip") || "local");
  const ipAllowed = await env.DB.prepare(
    `INSERT INTO redemption_ip_limits VALUES(?,unixepoch()/60,1)
    ON CONFLICT(ip_hash) DO UPDATE SET minute=excluded.minute,
    attempts=CASE WHEN minute=excluded.minute THEN attempts+1 ELSE 1 END
    WHERE minute<>excluded.minute OR attempts<15 RETURNING attempts`,
  )
    .bind(ip)
    .first();
  if (!ipAllowed) return Response.json({ error: "兑换过于频繁" }, { status: 429 });
  const code = (await req.json().catch(() => null))?.code;
  if (typeof code === "string" && code.length <= 128 && code.trim()) {
    const result = await redeem(env.DB, user.id, code.trim());
    if (result) {await touchActivity(user.id);return Response.json(result);}
  }
  return Response.json({ error: "兑换码无效或已使用" }, { status: 400 });
}

export const POST = privateApi(handlePOST);
