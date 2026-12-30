import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import {
  guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";

// Append-only admin notes on a todo (stored as events, never edited).
async function handlePOST(req: Request) {
  const guard = await guardOps(req, true);
  if (!guard.ok) return guard.response;
  const parsed = await readBody(req);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const key = idempotencyKey(req, body);
  if (!key) return json({ ok: false, error: "缺少 Idempotency-Key" }, 400);
  const todoId = typeof body.todoId === "string" ? body.todoId : "";
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (!todoId || !note) return json({ ok: false, error: "todoId 与备注必填" }, 400);
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const todo = await db.prepare("SELECT id FROM ops_todos WHERE id=?").bind(todoId).first().catch(() => null);
  if (!todo) return json({ ok: false, error: "待办不存在" }, 404);
  const id = newId("evt");
  await db.prepare(
    `INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
     VALUES(?,?,'note',?,'{}',?,?) ON CONFLICT(idempotency_key) DO NOTHING`,
  ).bind(id, todoId, note.slice(0, 2000), key, nowIso()).run();
  return json({ ok: true, id }, 201);
}

export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
