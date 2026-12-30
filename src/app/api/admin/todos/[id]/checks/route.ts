import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { OPS_SITES, type OpsSite } from "@/lib/admin-ops";
import {
  guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

async function handlePOST(req: Request, ctx: Ctx) {
  const guard = await guardOps(req, true);
  if (!guard.ok) return guard.response;
  const parsed = await readBody(req);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  if (!idempotencyKey(req, body)) return json({ ok: false, error: "缺少 Idempotency-Key" }, 400);
  const site = typeof body.site === "string" ? body.site : "";
  const evidence = typeof body.evidence === "string" ? body.evidence.trim() : "";
  if (!OPS_SITES.includes(site as OpsSite) || !evidence)
    return json({ ok: false, error: "站点与验证证据必填" }, 400);
  const { id } = await ctx.params;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const todo = await db.prepare("SELECT id FROM ops_todos WHERE id=?").bind(id).first().catch(() => null);
  if (!todo) return json({ ok: false, error: "待办不存在" }, 404);
  const checkId = newId("chk");
  await db.prepare(
    `INSERT INTO ops_checks(id,todo_id,site,kind,evidence,checked_at)
     VALUES(?,?,?,'production-verify',?,?)`,
  ).bind(checkId, id, site, evidence.slice(0, 1000), nowIso()).run();
  return json({ ok: true, checkId }, 201);
}

export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
