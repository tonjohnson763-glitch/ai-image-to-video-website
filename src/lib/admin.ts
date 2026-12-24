// 管理员后台：口令校验（env ADMIN_SECRET）+ 后台数据读写。
// 未设 ADMIN_SECRET 时后台锁定，不暴露任何数据。口令只在 Cloudflare Secret 里填，勿发聊天/勿提交 Git。
import { getDb, getDatabaseKind, listModerationLogs } from "@/lib/db";
import { wanReady } from "@/lib/paid-env";
import { isMjConfigured } from "@/lib/mj";
import { isDeepSeekConfigured } from "@/lib/deepseek";
import { listMailJobs, mailQueueStats, retryPendingMail } from "@/lib/mail";

export function adminConfigured(): boolean {
  return Boolean(process.env.ADMIN_SECRET?.trim());
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 校验请求头 x-admin-secret。未配置返回 "unconfigured"，错误返回 false。 */
export function checkAdmin(req: Request): true | false | "unconfigured" {
  const secret = process.env.ADMIN_SECRET?.trim();
  if (!secret) return "unconfigured";
  const given = req.headers.get("x-admin-secret") ?? "";
  return timingSafeEqual(given, secret) ? true : false;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function ensureCodesTable() {
  const db = await getDb();
  if (!db) return null;
  try {
    await db.prepare(
      `CREATE TABLE IF NOT EXISTS redemption_codes (
        id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE,
        credits INTEGER NOT NULL, used_by TEXT, used_at TEXT,
        created_at TEXT NOT NULL)`,
    ).run();
  } catch { /* 已存在或无权限，忽略 */ }
  return db;
}

export async function adminOverview() {
  const db = await ensureCodesTable();
  const kind = await getDatabaseKind();
  const counts: Record<string, number | null> = { users: null, tasks: null, imageTasks: null, hotPrompts: null, codes: null, codesUsed: null, moderationBlocked: null };
  if (db) {
    const tables: [string, string][] = [
      ["users", "users"], ["tasks", "generation_tasks"],
      ["imageTasks", "image_tasks"], ["hotPrompts", "hot_prompts"],
    ];
    for (const [key, table] of tables) {
      try {
        const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
        counts[key] = row?.n ?? 0;
      } catch { counts[key] = null; }
    }
    try {
      const row = await db.prepare("SELECT COUNT(*) AS n FROM moderation_logs").first<{ n: number }>();
      counts.moderationBlocked = row?.n ?? 0;
    } catch { counts.moderationBlocked = 0; }
    try {
      const row = await db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN used_at IS NOT NULL THEN 1 ELSE 0 END) AS used FROM redemption_codes").first<{ n: number; used: number | null }>();
      counts.codes = row?.n ?? 0; counts.codesUsed = row?.used ?? 0;
    } catch { /* 表未建 */ }
  }
  return {
    mode: wanReady()?"bailian":"mock",
    providers: {
      seedance:false, apimodels:false, kling:false,
      bailian: wanReady(), mj: isMjConfigured(), deepseek: isDeepSeekConfigured(),
    },
    database: kind, counts,
    mail: await mailQueueStats(),
    turnstileConfigured: Boolean(process.env.TURNSTILE_SECRET_KEY?.trim()),
  };
}

export async function adminLists() {
  const db = await ensureCodesTable();
  if (!db) return { users: [], tasks: [], imageTasks: [], hotPrompts: [], codes: [], moderationLogs: [], mailJobs: [] };
  const q = async (sql: string) => {
    try { return (await db.prepare(sql).all()).results ?? []; } catch { return []; }
  };
  return {
    users: await q("SELECT id,email,credits,created_at,email_verified_at FROM users ORDER BY created_at DESC LIMIT 100"),
    tasks: await q("SELECT id,prompt,model,mode,status,progress,error,user_id,created_at FROM generation_tasks ORDER BY created_at DESC LIMIT 50"),
    imageTasks: await q("SELECT id,prompt,aspect,speed,mode,status,error,user_id,created_at FROM image_tasks ORDER BY created_at DESC LIMIT 50"),
    hotPrompts: await q("SELECT id,rank,title,category,prompt,tag,uses,model_id,duration,aspect,enabled,author,code FROM hot_prompts ORDER BY rank ASC LIMIT 100"),
    codes: await q("SELECT id,credits,used_by,used_at,created_at FROM redemption_codes ORDER BY created_at DESC LIMIT 100"),
    mailJobs: await listMailJobs(50),
    moderationLogs: (await listModerationLogs(50)).map((l) => ({
      created_at: l.createdAt, category: l.category, entry: l.entry,
      prompt_preview: l.promptPreview, prompt_length: l.promptLength,
    })),
  };
}

export async function adminAction(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; code?: string }> {
  const db = await ensureCodesTable();
  if (!db) return { ok: false, error: "数据库未连接" };
  const action = String(body.action ?? "");
  try {
    if (action === "hot-create" || action === "hot-update") {
      const title = String(body.title ?? "").trim();
      const prompt = String(body.prompt ?? "").trim();
      if (!title || !prompt) return { ok: false, error: "标题和提示词必填" };
      const rank = Number(body.rank) || 99;
      const category = String(body.category ?? "热门").trim() || "热门";
      const tag = String(body.tag ?? "后台添加").trim();
      const modelId = String(body.modelId ?? "seedance-2.5");
      const duration = Number(body.duration) === 5 ? 5 : 10;
      const aspect = body.aspect === "16:9" ? "16:9" : "9:16";
      const enabled = body.enabled === false ? 0 : 1;
      if (action === "hot-create") {
        await db.prepare(
          `INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code)
           VALUES (?,?,?,?,?,0,?,?,?,'',?,'','','',?)`,
        ).bind(rank, title, category, prompt.slice(0, 500), tag, modelId, duration, aspect, enabled, `ADMIN-${Date.now()}`).run();
      } else {
        await db.prepare(
          `UPDATE hot_prompts SET rank=?,title=?,category=?,prompt=?,tag=?,model_id=?,duration=?,aspect=?,enabled=? WHERE id=?`,
        ).bind(rank, title, category, prompt.slice(0, 500), tag, modelId, duration, aspect, enabled, Number(body.id)).run();
      }
      return { ok: true };
    }
    if (action === "hot-delete") {
      await db.prepare("DELETE FROM hot_prompts WHERE id=?").bind(Number(body.id)).run();
      return { ok: true };
    }
    if (action === "credits-adjust") {
      const delta = Math.trunc(Number(body.delta) || 0);
      if (!body.userId || delta === 0) return { ok: false, error: "用户和积分变化必填" };
      const ref=String(body.requestId ?? "");
      if(!/^[a-f0-9-]{36}$/.test(ref) || !Number.isSafeInteger(delta))
        return {ok:false,error:"调账请求无效"};
      await db.prepare(`INSERT INTO credit_ledger(user_id,ref,kind,amount)
        VALUES(?,?,?,?) ON CONFLICT(ref,kind) DO NOTHING`)
        .bind(String(body.userId),ref,delta>0?"grant":"remove",Math.abs(delta)).run();
      return { ok: true };
    }
    if (action === "code-create") {
      const credits = Math.trunc(Number(body.credits) || 0);
      if (!Number.isSafeInteger(credits) || credits <= 0) return { ok: false, error: "积分必须大于 0" };
      const raw = [...crypto.getRandomValues(new Uint8Array(24))]
        .map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");
      const code = `KL-${raw.slice(0, 4)}-${raw.slice(4)}`;
      await db.prepare(
        "INSERT INTO redemption_codes (id,code_hash,credits,created_at) VALUES (?,?,?,?)",
      ).bind(crypto.randomUUID(), await sha256Hex(code), credits, new Date().toISOString()).run();
      return { ok: true, code }; // 明文只返回这一次，库里只存哈希
    }
    if (action === "mail-retry") {
      const r = await retryPendingMail();
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    return { ok: false, error: "未知操作" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "操作失败" };
  }
}
