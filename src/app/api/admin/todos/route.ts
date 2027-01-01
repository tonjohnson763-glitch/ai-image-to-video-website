import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { clampPage, validCode, validPriority, OPS_STATUSES } from "@/lib/admin-ops";
import {
  guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";

async function handleGET(req: Request) {
  const guard = await guardOps(req, false);
  if (!guard.ok) return guard.response;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const url = new URL(req.url);
  const { page, limit, offset } = clampPage(url.searchParams.get("page"));
  const status = url.searchParams.get("status") ?? "";
  const priority = url.searchParams.get("priority") ?? "";
  const where: string[] = [];
  const binds: unknown[] = [];
  if (OPS_STATUSES.includes(status as never)) { where.push("status=?"); binds.push(status); }
  if (validPriority(priority)) { where.push("priority=?"); binds.push(priority); }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = await db
    .prepare(`SELECT COUNT(*) AS n FROM ops_todos ${clause}`)
    .bind(...binds)
    .first<{ n: number }>()
    .catch(() => null);
  if (!total) return json({ ok: false, error: "待办表未就绪（迁移 0034 待执行）" }, 503);
  const rows = await db
    .prepare(
      `SELECT * FROM ops_todos ${clause}
       ORDER BY CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END,
                updated_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .bind(...binds, limit, offset)
    .all()
    .catch(() => null);
  const counts = await db
    .prepare("SELECT status, COUNT(*) AS n FROM ops_todos GROUP BY status")
    .all<{ status: string; n: number }>()
    .catch(() => null);
  if (!rows || !counts) return json({ ok: false, error: "待办读取失败，请刷新重试" }, 503);
  return json({
    ok: true, mode: guard.mode, page, limit, total: total.n,
    todos: rows.results ?? [],
    counts: Object.fromEntries((counts.results ?? []).map((r) => [r.status, r.n])),
  });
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
  if (!title || title.length > 200) return json({ ok: false, error: "标题必填（≤200字）" }, 400);
  const priority = validPriority(body.priority) ? body.priority : "P2";
  const description = typeof body.description === "string" ? body.description.slice(0, 4000) : "";
  const code = validCode(body.code)
    ? body.code
    : `KL-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${key.slice(0, 8).toUpperCase()}`;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const prior = await db
    .prepare("SELECT todo_id FROM ops_events WHERE idempotency_key=?")
    .bind(key)
    .first<{ todo_id: string }>()
    .catch(() => null);
  if (prior?.todo_id) {
    const todo = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(prior.todo_id).first();
    return json({ ok: true, idempotent: true, todo });
  }
  const id = newId("todo");
  const now = nowIso();
  const stmts = [
    db.prepare(
      `INSERT INTO ops_todos(id,code,title,description,priority,status,version,created_at,updated_at)
       VALUES(?,?,?,?,?,'pending',1,?,?)`,
    ).bind(id, code, title, description, priority, now, now),
    db.prepare(
      `INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
       VALUES(?,?,'created',?,?,?,?)`,
    ).bind(newId("evt"), id, title, JSON.stringify({ code, priority }), key, now),
  ];
  try {
    if (db.batch) await db.batch(stmts);
    else for (const stmt of stmts) await stmt.run();
  } catch {
    return json({ ok: false, error: "创建失败（编号可能重复）" }, 409);
  }
  const todo = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id).first();
  return json({ ok: true, todo }, 201);
}

export const GET = privateApi(handleGET);
export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
