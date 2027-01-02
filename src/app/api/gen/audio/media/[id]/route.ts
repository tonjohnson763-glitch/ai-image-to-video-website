import { privateApi } from "@/lib/private-api";
import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { bindings } from "@/lib/paid-env";

export const GET = privateApi(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const user = await getCurrentUser(req);
  const env = bindings();
  if (!user || !env) return new Response(null, { status: 401 });
  const row = await env.DB.prepare(`SELECT result_json FROM eva_calls
    WHERE id=? AND business='audio' AND user_id=? AND state='succeeded'`)
    .bind(id, user.id).first<{result_json: string}>();
  const mime = row && JSON.parse(row.result_json).mime;
  if (!mime || !/^audio\/[a-z0-9.+-]+$/i.test(mime)) return new Response(null, { status: 404 });
  const object = await env.VIDEOS.get("audio/" + id);
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body, { headers: { "Content-Type": mime, "X-Content-Type-Options": "nosniff" } });
});
