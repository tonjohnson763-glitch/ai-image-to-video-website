import { createHash, createHmac } from "node:crypto";
import type { getDb } from "@/lib/db";
import { adminAuditReady, paidSchemaReady, resources } from "@/lib/paid-env";
export type DB = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export const mode = () =>
  ["write", "read"].includes(process.env.ADMIN_USERS_MODE ?? "")
    ? process.env.ADMIN_USERS_MODE
    : "off";
export const sign = (data: unknown) =>
  createHmac("sha256", process.env.ADMIN_SECRET!.trim())
    .update(JSON.stringify(data))
    .digest("hex");
export type Snapshot = {
  id: string;
  disabled: number;
  auth_version: number;
  availableT: number;
  frozenT: number;
};
export const snapshot =
  "id,disabled,auth_version,cast(round(credits*10) as integer) availableT,cast(round(frozen*10) as integer) frozenT";
export const revision = (s: Snapshot) =>
  sign(["revision", s.id, s.disabled, s.auth_version, s.availableT, s.frozenT]);
export const operations = [
  "credits-adjust",
  "user-disable",
  "user-enable",
  "sessions-reset",
  "user-verify-email",
];
export const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export const failure = (status: number, code: string, error: string) => ({
  ok: false,
  status,
  code,
  error,
  traceId: crypto.randomUUID(),
});
const unavailable = () =>
  failure(503, "DATABASE_UPGRADE_PENDING", "存储或审计不可用，请核查回执");
const conflict = () =>
  failure(409, "REQUEST_CONFLICT", "编号已使用，请核查原回执");
const stale = () => failure(409, "STALE_STATE", "状态已改变，请刷新后重新确认");
const expired = () => failure(401, "SESSION_EXPIRED", "请重新登录");
export async function mutate(db: DB, b: Record<string, unknown>, key?: string) {
  if (mode() !== "write") return failure(403, "READ_ONLY", "未开启写入");
  if (!key) return expired();
  const {
    action,
    userId: id,
    requestId: r,
    confirmed,
    expectedAvailableT: expected,
    expectedFrozenT: frozen,
  } = b;
  const money = action === "credits-adjust";
  const fields =
    "action userId requestId reason revision confirmed" +
    (money ? " delta expectedAvailableT expectedFrozenT" : "");
  if (
    Object.keys(b).some((k) => !fields.split(" ").includes(k)) ||
    typeof action !== "string" ||
    !operations.includes(action) ||
    typeof id !== "string" ||
    !uuid.test(id) ||
    typeof r !== "string" ||
    !uuid.test(r) ||
    confirmed !== true ||
    typeof b.revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(b.revision)
  )
    return failure(400, "INVALID_INPUT", "参数或确认无效");
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (
    /@|https?:|bearer\s|(?:key|secret|token|password)\s*[:=]|[a-z0-9_-]{32,}|\d{11}/i.test(
      reason,
    )
  )
    return failure(422, "PRIVATE_REASON", "请移除个人信息、链接或凭据");
  if (!reason || [...reason].length > 500 || /\p{Cc}/u.test(reason))
    return failure(422, "REASON_REQUIRED", "请填写 1–500 字原因");
  const raw =
    typeof b.delta === "string" || Number.isSafeInteger(b.delta)
      ? String(b.delta)
      : "";
  const [integer, fraction = "0"] = raw.replace(/^-/, "").split(".");
  const delta = money
    ? (Number(integer) * 10 + Number(fraction)) * (raw.startsWith("-") ? -1 : 1)
    : 0;
  if (
    money &&
    (!/^-?(0|[1-9]\d*)(\.\d)?$/.test(raw) ||
      !delta ||
      ![expected, frozen, delta].every(Number.isSafeInteger) ||
      Math.abs(delta) > 2 ** 50)
  )
    return failure(422, "INVALID_DELTA", "请输入非零 0.1 倍数");
  const digest = sign([
    "admin:console",
    action,
    id,
    delta,
    reason,
    b.revision,
    expected,
    frozen,
  ]);
  const stmt = (sql: string, ...args: unknown[]) =>
    db.prepare(sql).bind(...args);
  const valid = () =>
    stmt(
      "select 1 from sessions where token_hash=? and user_id='admin:console' and expires_at>?",
      key,
      new Date().toISOString(),
    ).first();
  const read = () =>
    stmt("select " + snapshot + " from users where id=?", id).first<Snapshot>();
  async function replay(replayed: boolean) {
    const row = await stmt(
      "select a.user_id, a.action, r.* from admin_audit a left join admin_user_receipts r using(request_id) where a.request_id=?",
      r,
    ).first<Record<string, string | number | null>>();
    if (!row) return null;
    if (row.input_digest !== digest) return conflict();
    return {
      ok: true,
      status: 200,
      data: {
        requestId: r,
        userId: id,
        action,
        replayed,
        createdAt: new Date(Number(row.created) * 1000).toISOString(),
        wasDisabled: !!row.was_disabled,
        disabled: !!row.now_disabled,
        sessionsRevoked: !money && action !== "user-verify-email",
        beforeT: row.before_t,
        afterT: row.after_t,
        frozenT: row.frozen_t,
        deltaT: money ? delta : null,
      },
    };
  }
  try {
    const binding = resources().DB;
    if (
      !db.batch ||
      (binding && binding !== (db as unknown)) ||
      !(await adminAuditReady(db as never)) ||
      (money && !(await paidSchemaReady(db as never)))
    )
      return unavailable();
    // Pin the normalized definitions, not just object names. Re-check on every write.
    // Any intentional migration affecting this set requires review and an updated fingerprint.
    const schema = await stmt(
      "select sql from sqlite_master where name in ('audit_lock','audit_keep','immutable_update','immutable_delete','adjustment_once','adjustment_audit','revoke_disabled','adjust','receipt_no_change','receipt_no_delete','admin_user_receipts') order by name",
    ).all<{ sql: string }>();
    const ddl = schema.results?.map((r) => r.sql.replace(/\s+/g, "")).join("|");
    if (
      !ddl ||
      createHash("sha256").update(ddl).digest("hex") !==
        "c8d963cd2b1284b7bb6fbeaa357999545dc91cde693b4325487b77d9baac3352" ||
      !(await stmt(
        "select 1 from pragma_table_info('users') where name='last_seen_at' and type='INTEGER'",
      ).first())
    )
      return unavailable();
    if (!(await valid())) return expired();
    const previous = await replay(true);
    if (previous) return previous;
    const s = await read();
    if (!s) return failure(404, "NOT_FOUND", "用户不存在");
    const { disabled: old, availableT: a, frozenT: f, auth_version: v } = s;
    const verify = action === "user-verify-email";
    if (verify) {
      const row = await stmt(
        "select email_verified_at from users where id=?", id,
      ).first<{ email_verified_at: string | null }>();
      if (!row || row.email_verified_at) return stale();
    }
    const next =
      action === "user-disable" ? 1 : action === "user-enable" ? 0 : old;
    if (
      revision(s) !== b.revision ||
      (money && (expected !== a || frozen !== f)) ||
      (!money && action !== "sessions-reset" && !verify && next === old)
    )
      return stale();
    if (a + delta < 0)
      return failure(409, "INSUFFICIENT_AVAILABLE", "可用积分不足");
    if (
      ![a, f, a + delta].every((n) => Number.isSafeInteger(n) && n <= 2 ** 50)
    )
      return failure(422, "INVALID_DELTA", "金额超限");
    const guard = `(select id from users where id=? and disabled=? and auth_version=? and round(credits*10)=? and round(frozen*10)=? and exists(select 1 from sessions where user_id='admin:console' and token_hash=? and expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')))`;
    const args = [id, old, v, a, f, key];
    const kind = delta > 0 ? "grant" : "remove";
    const batch = money
      ? [
          stmt(
            `insert into credit_ledger(user_id,ref,kind,amount,reason) values(${guard},?,?,?,?)`,
            ...args,
            r,
            kind,
            Math.abs(delta) / 10,
            reason,
          ),
        ]
      : [
          stmt(
            `insert into admin_audit(user_id,request_id,action,reason,actor) values(${guard},?,?,?,'admin:console')`,
            ...args,
            r,
            action,
            reason,
          ),
        ];
    if (!money) {
      if (verify) {
        // Manual verification (mail undeliverable): mark verified only,
        // keep the customer's sessions and credits untouched.
        batch.push(
          stmt(
            "update users set email_verified_at=? where id=? and email_verified_at is null",
            new Date().toISOString(),
            id,
          ),
        );
      } else {
        batch.push(
          stmt(
            "update users set disabled=?" +
              (action === "user-disable" ? "" : ",auth_version=auth_version+1") +
              " where id=?",
            next,
            id,
          ),
        );
        if (action !== "user-disable")
          batch.push(stmt("delete from sessions where user_id=?", id));
      }
    }
    batch.push(
      stmt(
        `insert into admin_user_receipts(request_id,input_digest,was_disabled,now_disabled,before_t,after_t,frozen_t)
 values((select request_id from admin_audit a join users u on u.id=a.user_id where a.request_id=? and a.action=? and a.reason=? and u.id=? and u.disabled=? and u.auth_version=? and round(u.credits*10)=? and round(u.frozen*10)=? and ${money ? "exists(select 1 from credit_ledger where user_id=u.id and ref=a.request_id and kind=a.action and amount=a.amount and round(amount*10)=?)" : verify ? "u.email_verified_at is not null" : "not exists(select 1 from sessions where user_id=u.id)"}),?,?,?,?,?,?)`,
        r,
        money ? kind : action,
        reason,
        id,
        next,
        v + Number(!money && !verify),
        a + delta,
        f,
        ...(money ? [Math.abs(delta)] : []),
        digest,
        old,
        next,
        money ? a : null,
        money ? a + delta : null,
        money ? f : null,
      ),
    );
    try {
      await db.batch(batch);
    } catch {
      if (!(await valid())) return expired();
      const prior = await replay(true);
      if (prior) return prior;
      const current = await read();
      return current && revision(current) !== b.revision
        ? stale()
        : unavailable();
    }
    return (await replay(false)) ?? unavailable();
  } catch {
    return unavailable();
  }
}
