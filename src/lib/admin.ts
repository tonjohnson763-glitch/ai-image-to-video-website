import {mutate,operations} from '@/lib/admin-user-write';
// 管理员后台：口令校验（env ADMIN_SECRET）+ 后台数据读写。
// 未设 ADMIN_SECRET 时后台锁定，不暴露任何数据。口令只在 Cloudflare Secret 里填，勿发聊天/勿提交 Git。
import { getDb, getDatabaseKind, listModerationLogs } from "@/lib/db";
import { adminAuditReady, bindings, paidSchemaReady, wanReady } from "@/lib/paid-env";
import { isMjConfigured } from "@/lib/mj";
import { listMailJobs, mailQueueStats, retryPendingMail } from "@/lib/mail";
import { xpivotRealEnabled } from "@/lib/xpivot";
import { paidAccessPublic } from "@/lib/paid-access";
import {
  topLevelMode,
  xpivotAdminStatus,
  XPIVOT_STATUS_LABELS,
} from "@/lib/mode-status";
import {
  adminConfirmOrder,
  adminIssueOrder,
  adminListOrders,
  adminRefundOrder,
} from "@/lib/purchase-orders";
import { opsMode } from "@/lib/admin-ops";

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

export async function adminOverview() {
  const db = await getDb();
  const kind = await getDatabaseKind();
  // E-5.4A: never 500 on an old (0007) database; every probe degrades.
  const ready = await wanReady().catch(() => false);
  const schemaReady = db
    ? await paidSchemaReady(db as never).catch(() => false)
    : false;
  let xpivotPaused = true;
  let xpivotPriced = false;
  if (db && schemaReady) {
    try {
      xpivotPaused =
        (await db
          .prepare("SELECT paused FROM xpivot_health WHERE id=1")
          .bind()
          .first<{ paused: number }>())?.paused !== 0;
      const priced = await db
        .prepare(
          "SELECT count(*) AS n FROM model_prices WHERE provider='xpivot' AND duration=5 AND enabled=1",
        )
        .bind()
        .first<{ n: number }>();
      xpivotPriced = (priced?.n ?? 0) > 0;
    } catch {
      xpivotPaused = true;
      xpivotPriced = false;
    }
  }
  // Switches only; allowlist membership must not change the admin state.
  const xpivotStatus = xpivotAdminStatus({
    switchesOn: xpivotRealEnabled(),
    ready: schemaReady && xpivotPriced && Boolean(bindings()),
    paused: xpivotPaused,
    publicAccess: paidAccessPublic(),
  });
  const xpivotReady = xpivotStatus === "internal" || xpivotStatus === "public";
  const top = topLevelMode(ready, xpivotReady);
  const counts: Record<string, number | null> = {
    users: null,
    tasks: null,
    imageTasks: null,
    hotPrompts: null,
    codes: null,
    codesUsed: null,
    moderationBlocked: null,
  };
  if (db) {
    const tables: [string, string][] = [
      ["users", "users"],
      ["tasks", "generation_tasks"],
      ["imageTasks", "image_tasks"],
      ["hotPrompts", "hot_prompts"],
    ];
    for (const [key, table] of tables) {
      try {
        const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
        counts[key] = row?.n ?? 0;
      } catch {
        counts[key] = null;
      }
    }
    try {
      const row = await db.prepare("SELECT COUNT(*) AS n FROM moderation_logs").first<{ n: number }>();
      counts.moderationBlocked = row?.n ?? 0;
    } catch {
      counts.moderationBlocked = 0;
    }
    try {
      const row = await db
        .prepare(
          "SELECT COUNT(*) AS n, SUM(CASE WHEN used_at IS NOT NULL THEN 1 ELSE 0 END) AS used FROM redemption_codes",
        )
        .first<{ n: number; used: number | null }>();
      counts.codes = row?.n ?? 0;
      counts.codesUsed = row?.used ?? 0;
    } catch {
      /* 表未建 */
    }
  }
  return {
    mode: top.mode,
    label: top.label,
    // Status only; never expose key values or allowlist contents.
    channelStatus: xpivotStatus,
    channelStatusLabel: XPIVOT_STATUS_LABELS[xpivotStatus],
    providers: {
      seedance: false,
      apimodels: false,
      kling: false,
      bailian: ready,
      xpivot: xpivotReady,
      mj: isMjConfigured(),
      deepseek: false, // E-5.3: client removed; production Secret untouched
    },
    database: kind,
    counts,
    databaseUpgradePending: db
      ? !(await adminAuditReady(db as never).catch(() => false))
      : false,
    mail: await (async () => mailQueueStats())().catch(() => null),
    turnstileConfigured: Boolean(process.env.TURNSTILE_SECRET_KEY?.trim()),
    // Admin ops todos/changelog (0034): mode + four headline counts.
    // Degrades to nulls before the migration / while OPS_MODE=off.
    ops: await (async () => {
      const mode = opsMode();
      const empty = { mode, pending: null, doing: null, blocked: null, done: null };
      if (!db || mode === "off") return empty;
      try {
        const rows = await db
          .prepare("SELECT status, COUNT(*) AS n FROM ops_todos GROUP BY status")
          .all<{ status: string; n: number }>();
        const by = Object.fromEntries((rows.results ?? []).map((r) => [r.status, r.n]));
        return {
          mode,
          pending: by.pending ?? 0,
          doing: by.doing ?? 0,
          blocked: by.blocked ?? 0,
          done: by.done ?? 0,
        };
      } catch {
        return empty;
      }
    })(),
  };
}

function mailMask(input:unknown){const [name,host]=String(input??"").split("@");return host?name.slice(0,1)+"***@"+host:"—"}
export async function adminLists() {
  const db = await getDb();
  if (!db)
    return {
      users: [],
      tasks: [],
      imageTasks: [],
      hotPrompts: [],
      codes: [],
      moderationLogs: [],
      mailJobs: [],
      purchaseOrders: [],
    };
  const q = async (sql: string) => {
    try {
      return (await db.prepare(sql).all()).results ?? [];
    } catch {
      return [];
    }
  };
  return {
    users: [],
    wanHealth: (await q("SELECT failures,paused,pause_version FROM wan_health WHERE id=1"))[0],
    xpivotHealth: (await q("SELECT failures,paused,pause_version FROM xpivot_health WHERE id=1"))[0],
    wanJobs: await q(`SELECT id,provider,provider_id,state,resolution,day,
      CASE WHEN state IN ('completed','failed') THEN 0 ELSE credits END frozen,
      reserved_cost_fen,actual_cost_fen,cost_status,review_host,NULL reason,
      CASE WHEN state='copying' THEN unixepoch()-copy_started_at END copy_seconds
      FROM wan_jobs ORDER BY (state IN ('unknown','copying')) DESC,created DESC LIMIT 100`),
    tasks: await q(
      "SELECT id,printf('内容已隐藏 · %d 字',length(prompt)) prompt,model,mode,status,progress,NULL error,user_id,created_at FROM generation_tasks ORDER BY created_at DESC LIMIT 50",
    ),
    imageTasks: await q(
      "SELECT id,printf('内容已隐藏 · %d 字',length(prompt)) prompt,aspect,speed,mode,status,NULL error,user_id,created_at FROM image_tasks ORDER BY created_at DESC LIMIT 50",
    ),
    hotPrompts: await q(
      "SELECT id,rank,title,category,prompt,tag,uses,model_id,duration,aspect,enabled,author,code FROM hot_prompts ORDER BY rank ASC LIMIT 100",
    ),
    codes: await q(
      "SELECT id,substr(tail,-4) tail,credits,used_by,used_at,created_at FROM redemption_codes ORDER BY created_at DESC LIMIT 100",
    ),
    purchaseOrders: (await adminListOrders(db as never).catch(() => [])).map(o=>({id:o.id,email:mailMask(o.email),user_id:o.user_id,package_id:o.package_id,status:o.status,credits:o.credits,amount_fen:o.amount_fen,created_at:o.created_at,transaction_tail:o.transaction_tail,payment_channel:o.payment_channel,refunded_fen:o.refunded_fen})),
    mailJobs: (await listMailJobs(50)).map(m=>({id:m.id,to_email:mailMask(m.to_email),purpose:m.purpose,status:m.status,attempts:m.attempts,created_at:m.created_at,sent_at:m.sent_at})),
    moderationLogs: (await listModerationLogs(50)).map((l) => ({
      created_at: l.createdAt,
      category: l.category,
      entry: l.entry,
      prompt_preview: "内容已隐藏",
      prompt_length: l.promptLength,
    })),
  };
}

export async function adminAction(
  body: Record<string, unknown>, adminKey?:string,
): Promise<{ ok: boolean; error?: string; code?: string; status?: number; data?:unknown }> {
  const db = await getDb();
  if (!db) return { ok: false, error: "数据库未连接" };
  const action = String(body.action ?? "");
  if(operations.includes(action))return mutate(db,body,adminKey);
  try {
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const ref = String(body.requestId ?? "");
    if (!/^[a-f0-9-]{36}$/.test(ref) || !reason || reason.length > 500)
      return { ok: false, error: "请填写核查原因和有效请求编号" };
    const highImpact = [
      "wan-resume", "xpivot-resume", "hot-create", "hot-update", "hot-delete", "mail-retry",
      "wan-refund", "wan-cost", "wan-recheck", "code-create",
      "order-confirm", "order-issue", "order-refund",
    ].includes(action);
    if (highImpact && !(await adminAuditReady(db as never).catch(() => false)))
      return {
        ok: false,
        status: 503,
        code: "DATABASE_UPGRADE_PENDING",
        error: "数据库升级待完成，高影响管理员操作暂不可用",
      };
    if (action === "wan-resume") {
      const version = body.version;
      if (typeof version !== "number" || !Number.isSafeInteger(version))
        return { ok: false, error: "缺少暂停版本" };
      const previous = await db
        .prepare("SELECT version,reason FROM wan_resumes WHERE request_id=?")
        .bind(ref)
        .first();
      if (previous) return { ok: previous.version === version && previous.reason === reason };
      await db
        .prepare("INSERT INTO wan_resumes(request_id,version,reason) VALUES(?,?,?)")
        .bind(ref, version, reason)
        .run();
      return { ok: true };
    }
    if (action === "xpivot-resume") {
      const version = body.version;
      if (typeof version !== "number" || !Number.isSafeInteger(version))
        return { ok: false, error: "缺少暂停版本" };
      const previous = await db
        .prepare("SELECT version,reason FROM xpivot_resumes WHERE request_id=?")
        .bind(ref)
        .first();
      if (previous) return { ok: previous.version === version && previous.reason === reason };
      await db
        .prepare("INSERT INTO xpivot_resumes(request_id,version,reason) VALUES(?,?,?)")
        .bind(ref, version, reason)
        .run();
      return { ok: true };
    }
    if (["hot-create", "hot-update", "hot-delete", "mail-retry"].includes(action)) {
      await db
        .prepare("INSERT INTO admin_audit(request_id,action,user_id,reason) VALUES(?,?,?,?)")
        .bind(ref, "attempt:" + action, "admin", reason)
        .run();
    }
    if (action === "hot-create" || action === "hot-update") {
      const title = String(body.title ?? "").trim();
      const prompt = String(body.prompt ?? "").trim();
      if (!title || !prompt) return { ok: false, error: "标题和提示词必填" };
      const rank = Number(body.rank) || 99;
      const category = String(body.category ?? "热门").trim() || "热门";
      const tag = String(body.tag ?? "后台添加").trim();
      const modelId = String(body.modelId ?? "seedance-2.5");
      const durN = Number(body.duration);
      const duration = Number.isSafeInteger(durN) && durN >= 4 && durN <= 30 ? durN : 10;
      const aspect = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "adaptive"].includes(String(body.aspect)) ? String(body.aspect) : "9:16";
      const enabled = body.enabled === false ? 0 : 1;
      if (action === "hot-create") {
        await db
          .prepare(
            `INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code)
           VALUES (?,?,?,?,?,0,?,?,?,'',?,'','','',?)`,
          )
          .bind(
            rank,
            title,
            category,
            prompt.slice(0, 5000),
            tag,
            modelId,
            duration,
            aspect,
            enabled,
            `ADMIN-${Date.now()}`,
          )
          .run();
      } else {
        await db
          .prepare(
            `UPDATE hot_prompts SET rank=?,title=?,category=?,prompt=?,tag=?,model_id=?,duration=?,aspect=?,enabled=? WHERE id=?`,
          )
          .bind(
            rank,
            title,
            category,
            prompt.slice(0, 5000),
            tag,
            modelId,
            duration,
            aspect,
            enabled,
            Number(body.id),
          )
          .run();
      }
      return { ok: true };
    }
    if (action === "hot-delete") {
      await db.prepare("DELETE FROM hot_prompts WHERE id=?").bind(Number(body.id)).run();
      return { ok: true };
    }
    if (["wan-refund", "wan-cost", "wan-recheck"].includes(action)) {
      const job = String(body.jobId ?? "");
      if (action === "wan-recheck") {
        await db
          .prepare(
            `UPDATE wan_jobs SET state='polling',
          recheck_ref=?,reason=?,next_poll=0,review_until=unixepoch()+1800 WHERE id=? AND state='unknown'
          AND provider_id IS NOT NULL AND cost_mode='first_frame' AND NOT EXISTS(SELECT 1 FROM admin_audit WHERE request_id=?)`,
          )
          .bind(ref, reason, job, ref)
          .run();
        await db
          .prepare(
            `UPDATE wan_jobs SET recheck_ref=?,reason=?,next_poll=0,review_until=unixepoch()+1800
          WHERE id=? AND state='copying' AND copy_started_at<=unixepoch()-90 AND next_poll<=unixepoch()
          AND provider_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM admin_audit WHERE request_id=?)`,
          )
          .bind(ref, reason, job, ref)
          .run();
      } else if (action === "wan-refund") {
        await db
          .prepare(
            `UPDATE wan_jobs SET state='failed',manual_ref=?,reason=?,asset_hash=NULL,result_url=NULL
          WHERE id=? AND state IN ('unknown','copying','polling')`,
          )
          .bind(ref, reason, job)
          .run();
      } else {
        const cost = body.actualCostFen,
          seconds = body.actualOutputSeconds ?? null;
        if (
          typeof cost !== "number" ||
          !Number.isSafeInteger(cost) ||
          cost < 0 ||
          (seconds !== null &&
            (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds < 0))
        )
          return { ok: false, error: "请核实实际成本和输出时长" };
        await db
          .prepare(
            `UPDATE wan_jobs SET actual_cost_fen=?,actual_output_seconds=?,cost_status='confirmed',cost_ref=?,cost_reason=?
          WHERE id=? AND cost_status='unconfirmed'`,
          )
          .bind(cost, seconds, ref, reason, job)
          .run();
      }
      const row = await db.prepare("SELECT * FROM admin_audit WHERE request_id=?").bind(ref).first();
      const matches =
        row &&
        row.reason === reason &&
        (row.job_id === job &&
            (action === "wan-recheck"
              ? row.action === "recheck"
              : action === "wan-refund"
                ? row.action === "refund"
                : row.action === "confirm_cost_fen" && row.amount === body.actualCostFen));
      return matches ? { ok: true } : { ok: false, error: "状态或请求编号冲突" };
    }
    if (action === "code-create") {
      const credits = Math.trunc(Number(body.credits) || 0);
      if (![75, 90, 150, 300, 750].includes(credits)) return { ok: false, error: "不支持的面值" };
      const raw = [...crypto.getRandomValues(new Uint8Array(24))]
        .map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32])
        .join("");
      const code = `KL-${raw.slice(0, 4)}-${raw.slice(4)}`;
      await db
        .prepare(
          "INSERT INTO redemption_codes (id,code_hash,credits,created_at,tail,issue_reason) VALUES (?,?,?,?,?,?)",
        )
        .bind(ref, await sha256Hex(code), credits, new Date().toISOString(), code.slice(-4), reason)
        .run();
      return { ok: true, code }; // 明文只返回这一次，库里只存哈希
    }
    if (action === "order-confirm" || action === "order-issue" || action === "order-refund") {
      // Manual-payment orders: confirm from the official bill only, issue
      // the bound code idempotently, refund revokes entitlement once.
      const orderId = String(body.orderId ?? "");
      if (!orderId) return { ok: false, error: "缺少订单号" };
      await db
        .prepare("INSERT INTO admin_audit(request_id,action,user_id,reason) VALUES(?,?,?,?) ON CONFLICT(request_id) DO NOTHING")
        .bind(ref, "attempt:" + action, "admin", reason)
        .run()
        .catch(() => null);
      const result =
        action === "order-confirm"
          ? await adminConfirmOrder(db as never, orderId, String(body.channel ?? ""), String(body.transactionId ?? ""), reason)
          : action === "order-issue"
            ? await adminIssueOrder(db as never, orderId, reason)
            : await adminRefundOrder(db as never, orderId, reason);
      if ("error" in result) return { ok: false, error: result.error, status: result.status };
      return { ok: true, code: "code" in result ? (result.code as string | undefined) : undefined };
    }
    if (action === "mail-retry") {
      const r = await retryPendingMail();
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    return { ok: false, error: "未知操作" };
  } catch {
    return { ok: false, error: "操作失败，请检查任务状态及请求编号" };
  }
}
