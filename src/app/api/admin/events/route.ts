import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { clampPage } from "@/lib/admin-ops";
import { guardOps, json, methodNotAllowed } from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";

async function handleGET(req: Request) {
  const guard = await guardOps(req, false);
  if (!guard.ok) return guard.response;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const url = new URL(req.url);
  const { page, limit, offset } = clampPage(url.searchParams.get("page"));
  const todoId = url.searchParams.get("todoId") ?? "";
  const clause = todoId ? "WHERE todo_id=?" : "";
  const binds = todoId ? [todoId] : [];
  const total = await db.prepare(`SELECT COUNT(*) AS n FROM ops_events ${clause}`)
    .bind(...binds).first<{ n: number }>().catch(() => null);
  if (!total) return json({ ok: false, error: "事件表未就绪（迁移 0034 待执行）" }, 503);
  const rows = await db.prepare(
    `SELECT * FROM ops_events ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
  ).bind(...binds, limit, offset).all().catch(() => ({ results: [] }));
  return json({ ok: true, mode: guard.mode, page, limit, total: total.n, events: rows.results ?? [] });
}

export const GET = privateApi(handleGET);
export const DELETE = privateApi(async () => methodNotAllowed());
