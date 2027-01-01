// 发信抽象层：Resend HTTP API + mail_jobs 队列。
// 未填 RESEND_API_KEY 时不假装发信：任务以 pending_no_key 留待发，
// 后台「邮件队列」可见；填好密钥+验证发信域名后在后台点重试发送。
// 密钥只填 Cloudflare Secret，勿发聊天/勿提交 Git。

import { getDb, getDatabaseKind } from "@/lib/db";

export type MailPurpose = "verify" | "reset";

export function isMailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function siteUrl(): string {
  return (process.env.SITE_URL?.trim() || "https://keylife.cyou").replace(/\/$/, "");
}

function mailFrom(): string {
  return process.env.MAIL_FROM?.trim() || "keylife <onboarding@resend.dev>";
}

export async function ensureMailTable(): Promise<void> {
  const db = await getDb();
  if (!db || (await getDatabaseKind()) === "d1") return; // D1 schema changes are migration-only.
  try {
    await db.prepare(
      `CREATE TABLE IF NOT EXISTS mail_jobs (
        id TEXT PRIMARY KEY, to_email TEXT NOT NULL, purpose TEXT NOT NULL,
        subject TEXT NOT NULL, body_text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT, created_at TEXT NOT NULL, sent_at TEXT)`,
    ).run();
    await db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_mail_jobs_to ON mail_jobs(to_email, purpose, created_at)",
    ).run();
  } catch { /* 已存在忽略 */ }
}

/** 最近一封同类邮件时间 + 窗口内计数，供重发冷却/限额判断。 */
export async function mailSendStats(
  email: string, purpose: MailPurpose,
): Promise<{ lastAt: number | null; lastHour: number; lastDay: number }> {
  const db = await getDb();
  if (!db) return { lastAt: null, lastHour: 0, lastDay: 0 };
  await ensureMailTable();
  const now = Date.now();
  const hourAgo = new Date(now - 3600_000).toISOString();
  const dayAgo = new Date(now - 24 * 3600_000).toISOString();
  try {
    const last = await db.prepare(
      "SELECT created_at FROM mail_jobs WHERE to_email=? AND purpose=? ORDER BY created_at DESC LIMIT 1",
    ).bind(email, purpose).first<{ created_at: string }>();
    const h = await db.prepare(
      "SELECT COUNT(*) AS n FROM mail_jobs WHERE to_email=? AND purpose=? AND created_at>?",
    ).bind(email, purpose, hourAgo).first<{ n: number }>();
    const d = await db.prepare(
      "SELECT COUNT(*) AS n FROM mail_jobs WHERE to_email=? AND purpose=? AND created_at>?",
    ).bind(email, purpose, dayAgo).first<{ n: number }>();
    return {
      lastAt: last ? Date.parse(last.created_at) : null,
      lastHour: h?.n ?? 0,
      lastDay: d?.n ?? 0,
    };
  } catch {
    return { lastAt: null, lastHour: 0, lastDay: 0 };
  }
}

async function trySendViaResend(
  to: string, subject: string, text: string, html?: string,
): Promise<{ ok: boolean; error?: string; providerId?: string }> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return { ok: false, error: "RESEND_API_KEY 未配置" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: mailFrom(), to: [to], subject, text, ...(html ? { html } : {}) }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      return { ok: false, error: `Resend ${res.status}: ${detail}` };
    }
    const data = (await res.json().catch(() => null)) as { id?: string } | null;
    return { ok: true, providerId: data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "发信网络错误" };
  }
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** 记录发送结果；provider_id 是 Resend 回执号，供后台查投递状态。
 *  列未迁移的环境自动退回不写该列，避免状态丢失导致重复发送。 */
async function markJob(
  db: Db, id: string, r: { ok: boolean; error?: string; providerId?: string },
): Promise<void> {
  const base = "status=?, attempts=attempts+1, last_error=?, sent_at=?, body_text=CASE WHEN ? THEN '' ELSE body_text END";
  const args = [
    r.ok ? "sent" : "failed", r.ok ? null : (r.error ?? "发送失败"),
    r.ok ? new Date().toISOString() : null, r.ok ? 1 : 0,
  ];
  try {
    await db.prepare(`UPDATE mail_jobs SET ${base}, provider_id=? WHERE id=?`)
      .bind(...args, r.providerId ?? null, id).run();
  } catch {
    await db.prepare(`UPDATE mail_jobs SET ${base} WHERE id=?`)
      .bind(...args, id).run().catch(() => {});
  }
}

/** 入队并立即尝试发送；无密钥时留 pending_no_key，不谎报已发送。 */
export async function enqueueMail(
  to: string, purpose: MailPurpose, subject: string, bodyText: string, html?: string,
): Promise<{ status: string }> {
  const db = await getDb();
  if (!db) return { status: "no_db" };
  await ensureMailTable();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const configured = isMailConfigured();
  await db.prepare(
    `INSERT INTO mail_jobs (id,to_email,purpose,subject,body_text,status,attempts,last_error,created_at,sent_at)
     VALUES (?,?,?,?,?,?,?,?,?,NULL)`,
  ).bind(
    id, to, purpose, subject, bodyText,
    configured ? "pending" : "pending_no_key", 0,
    configured ? null : "RESEND_API_KEY 未配置，待填密钥后发送", now,
  ).run();
  if (!configured) {
    console.warn(`[mail] 未配置 RESEND_API_KEY，邮件待发 job=${id} purpose=${purpose}`);
    return { status: "pending_no_key" };
  }
  const r = await trySendViaResend(to, subject, bodyText, html);
  // On success the body (which contains the verify/reset link) is wiped
  // in the same update; only the status record is retained.
  await markJob(db, id, r);
  if (!r.ok) console.error(`[mail] 发送失败 job=${id}: ${r.error}`);
  return { status: r.ok ? "sent" : "failed" };
}

/** 后台重试：发送所有待发/失败任务（最多 20 封）。无密钥直接返回。 */
export async function retryPendingMail(): Promise<{ ok: boolean; error?: string; sent?: number; failed?: number }> {
  if (!isMailConfigured()) return { ok: false, error: "RESEND_API_KEY 未配置，先在 Cloudflare Secret 填好并验证发信域名" };
  const db = await getDb();
  if (!db) return { ok: false, error: "数据库未连接" };
  await ensureMailTable();
  const { results } = await db.prepare(
    "SELECT id,to_email,subject,body_text FROM mail_jobs WHERE status IN ('pending','pending_no_key','failed') ORDER BY created_at ASC LIMIT 20",
  ).all<{ id: string; to_email: string; subject: string; body_text: string }>();
  let sent = 0, failed = 0;
  for (const job of results ?? []) {
    const r = await trySendViaResend(job.to_email, job.subject, job.body_text);
    await markJob(db, job.id, r);
    if (r.ok) sent++; else failed++;
  }
  return { ok: true, sent, failed };
}

export async function mailQueueStats(): Promise<{ configured: boolean; pending: number; failed: number; sent: number }> {
  const db = await getDb();
  const base = { configured: isMailConfigured(), pending: 0, failed: 0, sent: 0 };
  if (!db) return base;
  await ensureMailTable();
  try {
    const { results } = await db.prepare(
      "SELECT status, COUNT(*) AS n FROM mail_jobs GROUP BY status",
    ).all<{ status: string; n: number }>();
    for (const r of results ?? []) {
      if (r.status === "sent") base.sent = r.n;
      else if (r.status === "failed") base.failed = r.n;
      else base.pending += r.n;
    }
  } catch { /* 表未建 */ }
  return base;
}

/** 后台列表只给元数据，不暴露正文里的 token 链接。 */
export async function listMailJobs(limit = 50) {
  const db = await getDb();
  if (!db) return [];
  await ensureMailTable();
  try {
    try {
      const { results } = await db.prepare(
        "SELECT id,to_email,purpose,subject,status,attempts,last_error,created_at,sent_at,provider_id FROM mail_jobs ORDER BY created_at DESC LIMIT ?",
      ).bind(limit).all();
      return results ?? [];
    } catch {
      const { results } = await db.prepare(
        "SELECT id,to_email,purpose,subject,status,attempts,last_error,created_at,sent_at FROM mail_jobs ORDER BY created_at DESC LIMIT ?",
      ).bind(limit).all();
      return results ?? [];
    }
  } catch {
    return [];
  }
}
