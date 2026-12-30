import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { validateTransition } from "@/lib/admin-ops";
import {
  expectedVersion, guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

// Lifecycle actions that are not plain status moves: archive (done→archived),
// stop (→stopped, reason required), resume (stopped→pending).
async function handlePOST(req: Request, ctx: Ctx) {
  const guard = await guardOps(req, true);
  if (!guard.ok) return guard.response;
  const parsed = await readBody(req);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const key = idempotencyKey(req, body);
  const version = expectedVersion(body);
  if (!key) return json({ ok: false, error: "缺少 Idempotency-Key" }, 400);
  if (!version) return json({ ok: false, error: "缺少 expectedVersion" }, 400);
  const action = typeof body.action === "string" ? body.action : "";
  const to = action === "archive" ? "archived"
    : action === "stop" ? "stopped"
    : action === "resume" ? "pending" : "";
  if (!to) return json({ ok: false, error: "未知生命周期动作" }, 400);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (action === "stop" && !reason)
    return json({ ok: false, error: "停止必须填写原因", missing: ["reason"] }, 422);
  const { id } = await ctx.params;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const todo = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id)
    .first<Record<string, unknown>>().catch(() => null);
  if (!todo) return json({ ok: false, error: "待办不存在" }, 404);
  const check = validateTransition({ from: String(todo.status), to, reason: reason || "lifecycle" });
  if (!check.ok) return json({ ok: false, error: check.error, missing: check.missing ?? [] }, check.status);
  const now = nowIso();
  const res = await db.prepare(
    `UPDATE ops_todos SET status=?,version=version+1,updated_at=?,
       archived_at=CASE WHEN ?='archived' THEN ? ELSE archived_at END
     WHERE id=? AND version=? AND status=?`,
  ).bind(to, now, to, now, id, version, String(todo.status)).run().catch(() => null);
  const changes = (res as { meta?: { changes?: number }; changes?: number } | null)?.meta?.changes
    ?? (res as { changes?: number } | null)?.changes;
  if (!changes) return json({ ok: false, error: "版本或状态冲突，请刷新后重试" }, 409);
  await db.prepare(
    `INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
     VALUES(?,?,'lifecycle',?,?,?,?) ON CONFLICT(idempotency_key) DO NOTHING`,
  ).bind(newId("evt"), id, `${action}${reason ? "：" + reason : ""}`,
    JSON.stringify({ action, from: todo.status, to, reason }), key, now).run().catch(() => null);
  const updated = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id).first();
  return json({ ok: true, todo: updated });
}

export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
