import { privateApi } from "@/lib/private-api";
import { getDb } from "@/lib/db";
import { completionMissing, OPS_SITES, type OpsSite } from "@/lib/admin-ops";
import {
  expectedVersion, guardOps, idempotencyKey, json, methodNotAllowed, newId, nowIso, readBody,
} from "@/lib/admin-ops-route";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

// Done gate (GPT V1.0): status ready + production evidence for BOTH
// sites + recorded Jordan authorization. Missing pieces → 422 + missing[].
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
  const { id } = await ctx.params;
  const db = await getDb();
  if (!db) return json({ ok: false, error: "数据库未连接" }, 503);
  const todo = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id)
    .first<Record<string, unknown>>().catch(() => null);
  if (!todo) return json({ ok: false, error: "待办不存在" }, 404);
  if (todo.status === "done") return json({ ok: true, idempotent: true, todo });
  const existing = await db
    .prepare("SELECT DISTINCT site FROM ops_checks WHERE todo_id=?")
    .bind(id).all<{ site: string }>().catch(() => ({ results: [] }));
  const checks = Array.isArray(body.checks) ? body.checks : [];
  const authorization = (body.authorization ?? null) as
    { by?: unknown; at?: unknown; note?: unknown } | null;
  const missing = completionMissing({
    status: String(todo.status),
    checks: checks as { site?: unknown; evidence?: unknown }[],
    existingCheckSites: (existing.results ?? []).map((r) => r.site),
    authorization,
  });
  if (missing.length)
    return json({ ok: false, error: "完成门槛未满足", missing }, 422);
  const now = nowIso();
  const stmts = [];
  for (const c of checks as { site?: unknown; evidence?: unknown }[]) {
    if (typeof c.site === "string" && OPS_SITES.includes(c.site as OpsSite)
      && typeof c.evidence === "string" && c.evidence.trim())
      stmts.push(db.prepare(
        `INSERT INTO ops_checks(id,todo_id,site,kind,evidence,checked_at)
         VALUES(?,?,?,'production-verify',?,?)`,
      ).bind(newId("chk"), id, c.site, c.evidence.trim().slice(0, 1000), now));
  }
  stmts.push(db.prepare(
    `UPDATE ops_todos SET status='done',completed_at=?,version=version+1,updated_at=?
     WHERE id=? AND version=? AND status='ready'`,
  ).bind(now, now, id, version));
  stmts.push(db.prepare(
    `INSERT INTO ops_events(id,todo_id,kind,detail,payload,idempotency_key,created_at)
     VALUES(?,?,'completed',?,?,?,?)`,
  ).bind(newId("evt"), id, "双站生产验证通过，Jordan 授权完成",
    JSON.stringify({ authorization }), key, now));
  const changelogTitle = typeof body.changelogTitle === "string" && body.changelogTitle.trim()
    ? body.changelogTitle.trim().slice(0, 200) : String(todo.title);
  const changelogBody = typeof body.changelogBody === "string"
    ? body.changelogBody.slice(0, 4000) : String(todo.description ?? "");
  stmts.push(db.prepare(
    `INSERT INTO ops_changelog(id,todo_id,title,body,kind,created_at)
     VALUES(?,?,?,?,'release',?)`,
  ).bind(newId("log"), id, changelogTitle, changelogBody, now));
  try {
    if (db.batch) await db.batch(stmts);
    else for (const s of stmts) await s.run();
  } catch {
    return json({ ok: false, error: "完成失败（版本冲突或重复提交）" }, 409);
  }
  const updated = await db.prepare("SELECT * FROM ops_todos WHERE id=?").bind(id).first();
  if ((updated as Record<string, unknown>)?.status !== "done")
    return json({ ok: false, error: "版本冲突，请刷新后重试" }, 409);
  return json({ ok: true, todo: updated });
}

export const POST = privateApi(handlePOST);
export const DELETE = privateApi(async () => methodNotAllowed());
