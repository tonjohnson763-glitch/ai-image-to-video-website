import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { OPS_IMPORT_RECORD, opsImportEnabled } from "@/lib/admin-ops";
import {
  guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";

// Applies the first historical import exactly once (idempotent by code).
// Requires OPS_MODE=write and OPS_IMPORT_ENABLED=1.
async function handlePOST(req: Request) {
  const guard = await guardOps(req, true);
  if (!guard.ok) return guard.response;
  if (!opsImportEnabled())
    return json({ ok: false, error: "OPS_IMPORT_ENABLED 未开启" }, 403);
  const parsed = await readBody(req);
  if ("response" in parsed) return parsed.response;
  const key = idempotencyKey(req, parsed.body);
  if (!key) return json({ ok: false, error: "缺少 Idempotency-Key" }, 400);
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const r = OPS_IMPORT_RECORD;
  const existing = await db.prepare("SELECT * FROM ops_todos WHERE code=?")
    .bind(r.code).first().catch(() => null);
  if (existing) return json({ ok: true, idempotent: true, todo: existing });
  const id = newId("todo");
  const now = nowIso();
  const stmts = [
    db.prepare(
      `INSERT INTO ops_todos(id,code,title,description,priority,status,version,created_at,updated_at,completed_at)
       VALUES(?,?,?,?,?,'done',1,?,?,?)`,
    ).bind(id, r.code, r.title, r.description, r.priority, now, now, now),
    ...r.checks.map((c) => db.prepare(
      `INSERT INTO ops_checks(id,todo_id,site,kind,evidence,checked_at)
       VALUES(?,?,?,'production-verify',?,?)`,
    ).bind(newId("chk"), id, c.site, c.evidence, now)),
    db.prepare(
      `INSERT INTO ops_changelog(id,todo_id,title,body,kind,created_at)
       VALUES(?,?,?,?,'release',?)`,
    ).bind(newId("log"), id, r.changelog.title, r.changelog.body, now),
    db.prepare(
      `INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
       VALUES(?,?,'imported',?,?,?,?)`,
    ).bind(newId("evt"), id, "历史导入：Wan 3.0 降价（双站已验证，Jordan 已授权）",
      JSON.stringify({ authorization: r.authorization }), key, now),
  ];
  try {
    if (db.batch) await db.batch(stmts);
    else for (const s of stmts) await s.run();
  } catch {
    return json({ ok: false, error: "导入失败（可能已导入）" }, 409);
  }
  const todo = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id).first();
  return json({ ok: true, todo }, 201);
}

export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
