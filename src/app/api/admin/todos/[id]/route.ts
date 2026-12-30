import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { validPriority } from "@/lib/admin-ops";
import {
  expectedVersion, guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

async function handleGET(req: Request, ctx: Ctx) {
  const guard = await guardOps(req, false);
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const todo = await db.prepare("SELECT * FROM ops_todos WHERE id=? OR code=?")
    .bind(id, id).first().catch(() => null);
  if (!todo) return json({ ok: false, error: "待办不存在" }, 404);
  const tid = String((todo as Record<string, unknown>).id);
  const [checks, milestones, events] = await Promise.all([
    db.prepare("SELECT * FROM ops_checks WHERE todo_id=? ORDER BY checked_at").bind(tid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT * FROM ops_milestones WHERE todo_id=? ORDER BY created_at").bind(tid).all().catch(() => ({ results: [] })),
    db.prepare("SELECT * FROM ops_events WHERE todo_id=? ORDER BY created_at DESC LIMIT 50").bind(tid).all().catch(() => ({ results: [] })),
  ]);
  return json({
    ok: true, mode: guard.mode, todo,
    checks: checks.results ?? [], milestones: milestones.results ?? [], events: events.results ?? [],
  });
}

async function handlePATCH(req: Request, ctx: Ctx) {
  const guard = await guardOps(req, true);
  if (!guard.ok) return guard.response;
  const parsed = await readBody(req);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const key = idempotencyKey(req, body);
  const version = expectedVersion(body);
  if (!key) return json({ ok: false, error: "缺少 Idempotency-Key" }, 400);
  if (!version) return json({ ok: false, error: "缺少 expectedVersion" }, 400);
  const { id } = await ctx.params;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const todo = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id)
    .first<Record<string, unknown>>().catch(() => null);
  if (!todo) return json({ ok: false, error: "待办不存在" }, 404);
  const title = typeof body.title === "string" && body.title.trim()
    ? body.title.trim().slice(0, 200) : String(todo.title);
  const description = typeof body.description === "string"
    ? body.description.slice(0, 4000) : String(todo.description ?? "");
  const priority = validPriority(body.priority) ? body.priority : String(todo.priority);
  const now = nowIso();
  const res = await db.prepare(
    `UPDATE ops_todos SET title=?,description=?,priority=?,version=version+1,updated_at=?
     WHERE id=? AND version=?`,
  ).bind(title, description, priority, now, id, version).run().catch(() => null);
  const changes = (res as { meta?: { changes?: number }; changes?: number } | null)?.meta?.changes
    ?? (res as { changes?: number } | null)?.changes;
  if (!changes) return json({ ok: false, error: "版本冲突，请刷新后重试" }, 409);
  await db.prepare(
    `INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
     VALUES(?,?,'updated',?,?,?,?) ON CONFLICT(idempotency_key) DO NOTHING`,
  ).bind(newId("evt"), id, title, JSON.stringify({ priority }), key, now).run().catch(() => null);
  const updated = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id).first();
  return json({ ok: true, todo: updated });
}

export const GET = privateApi(handleGET);
export const PATCH = privateApi(handlePATCH);
export const DELETE = privateApi(async () => methodNotAllowed());
