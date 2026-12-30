import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { clampPage } from "@/lib/admin-ops";
import {
  guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";

// Admin-only changelog. Public /changelog stays 404 (no public route).
async function handleGET(req: Request) {
  const guard = await guardOps(req, false);
  if (!guard.ok) return guard.response;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const { page, limit, offset } = clampPage(new URL(req.url).searchParams.get("page"));
  const total = await db.prepare("SELECT COUNT(*) AS n FROM ops_changelog")
    .first<{ n: number }>().catch(() => null);
  if (!total) return json({ ok: false, error: "更新日志表未就绪（迁移 0034 待执行）" }, 503);
  const rows = await db.prepare(
    `SELECT c.*, t.code AS todo_code FROM ops_changelog c
     LEFT JOIN ops_todos t ON t.id=c.todo_id
     ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
  ).bind(limit, offset).all().catch(() => ({ results: [] }));
  return json({ ok: true, mode: guard.mode, page, limit, total: total.n, entries: rows.results ?? [] });
}

async function handlePOST(req: Request) {
  const guard = await guardOps(req, true);
  if (!guard.ok) return guard.response;
  const parsed = await readBody(req);
  if ("response" in parsed) return parsed.response;
  const { body } = parsed;
  const key = idempotencyKey(req, body);
  if (!key) return json({ ok: false, error: "缺少 Idempotency-Key" }, 400);
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return json({ ok: false, error: "标题必填" }, 400);
  const kind = body.kind === "correction" ? "correction" : body.kind === "note" ? "note" : "release";
  const supersedesId = kind === "correction" && typeof body.supersedesId === "string"
    ? body.supersedesId : null;
  if (kind === "correction" && !supersedesId)
    return json({ ok: false, error: "更正必须指向被更正条目 supersedesId" }, 422);
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const id = newId("log");
  const now = nowIso();
  try {
    await db.prepare(
      `INSERT INTO ops_changelog(id,todo_id,title,body,kind,supersedes_id,created_at)
       VALUES(?,?,?,?,?,?,?)`,
    ).bind(id, typeof body.todoId === "string" ? body.todoId : null,
      title.slice(0, 200),
      typeof body.body === "string" ? body.body.slice(0, 4000) : "",
      kind, supersedesId, now).run();
    await db.prepare(
      `INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
       VALUES(?,?,?, ?,?,?,?) ON CONFLICT(idempotency_key) DO NOTHING`,
    ).bind(newId("evt"), typeof body.todoId === "string" ? body.todoId : null,
      `changelog:${kind}`, title, JSON.stringify({ changelogId: id, supersedesId }), key, now)
      .run().catch(() => null);
  } catch {
    return json({ ok: false, error: "写入失败" }, 409);
  }
  return json({ ok: true, id }, 201);
}

export const GET = privateApi(handleGET);
export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
