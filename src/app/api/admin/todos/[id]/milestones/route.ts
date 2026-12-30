import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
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
  const { id } = await ctx.params;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  // Mark done: { milestoneId } ; create: { title }
  if (typeof body.milestoneId === "string") {
    await db.prepare("UPDATE ops_milestones SET done_at=? WHERE id=? AND todo_id=? AND done_at IS NULL")
      .bind(nowIso(), body.milestoneId, id).run().catch(() => null);
    return json({ ok: true });
  }
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return json({ ok: false, error: "里程碑标题必填" }, 400);
  const todo = await db.prepare("SELECT id FROM ops_todos WHERE id=?").bind(id).first().catch(() => null);
  if (!todo) return json({ ok: false, error: "待办不存在" }, 404);
  const mid = newId("ms");
  await db.prepare("INSERT INTO ops_milestones(id,todo_id,title,created_at) VALUES(?,?,?,?)")
    .bind(mid, id, title.slice(0, 200), nowIso()).run();
  return json({ ok: true, milestoneId: mid }, 201);
}

export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
