// 数据库接入，双后端：
// 1. Cloudflare Workers：D1（binding: DB，库名 ai-image-to-video-db）优先。
// 2. 阿里云香港 Docker / 本地 Node：无 D1 绑定时用 Node 内置 node:sqlite，
//    文件路径 env SQLITE_PATH 或默认 ./data/app.db，自动建目录/建表，
//    hot_prompts 为空时用静态 12 条种子填充。两边数据不互通。
// 所有函数静默兜底不抛错；SQLite 懒加载，构建时不打开数据库。
// 表结构见 migrations/0001_init.sql（任务/热门提示词）与 0002_auth.sql（账号/会话）。

import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Task, TaskMode, TaskStatus } from "@/lib/tasks";
import { HOT_PROMPTS_FALLBACK, type HotPrompt } from "@/lib/hot-prompts";

/** D1 的最小接口（不引入 @cloudflare/workers-types 依赖）。SQLite 适配成同一形状。 */
interface PreparedStatementLike {
  bind(...values: unknown[]): PreparedStatementLike;
  run(): Promise<unknown>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}
interface DatabaseLike {
  prepare(sql: string): PreparedStatementLike;
  // D1 native batch is a single transaction; the SQLite adapter below
  // implements the same contract with BEGIN/COMMIT.
  batch?(statements: PreparedStatementLike[]): Promise<unknown[]>;
}

/** Run statements atomically where the backend supports it (D1 batch /
 * SQLite transaction). Returns per-statement results in order. */
export async function runBatch(
  db: DatabaseLike, statements: PreparedStatementLike[],
): Promise<unknown[]> {
  if (typeof db.batch === "function") return db.batch(statements);
  const out: unknown[] = [];
  for (const stmt of statements) out.push(await stmt.run());
  return out;
}

export function batchChanges(result: unknown): number | undefined {
  const r = result as { meta?: { changes?: number }; changes?: number } | null;
  return r?.meta?.changes ?? r?.changes;
}

export type DatabaseKind = "d1" | "sqlite";

// ---------- SQLite 后端（Node 内置 node:sqlite，需 Node >= 22.5，Docker 用 node:24） ----------

interface SqliteStatement {
  run(...values: unknown[]): unknown;
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
}
interface SqliteDb {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): void;
}

const globalStore = globalThis as typeof globalThis & {
  __i2vSqlite?: Promise<DatabaseLike | null>;
};

async function openSqlite(): Promise<DatabaseLike | null> {
  try {
    // 用 Function 构造动态 import，避免打包器（尤其 Cloudflare OpenNext）
    // 在构建时解析 node:sqlite / node:fs。必须懒构造：Workers 禁止
    // eval/Function 构造，模块顶层执行会让所有 import 本文件的路由 500。
    const dynImport = new Function("specifier", "return import(specifier)") as (
      specifier: string,
    ) => Promise<Record<string, unknown>>;
    const sqlite = await dynImport("node:sqlite");
    const fs = await dynImport("node:fs");
    const path = await dynImport("node:path");
    const DatabaseSync = sqlite.DatabaseSync as new (file: string) => SqliteDb;
    const mkdirSync = fs.mkdirSync as (dir: string, opts: { recursive: boolean }) => void;
    const dirname = path.dirname as (p: string) => string;
    const resolve = path.resolve as (...parts: string[]) => string;

    const file = resolve(process.env.SQLITE_PATH || "./data/app.db");
    mkdirSync(dirname(file), { recursive: true });
    const raw = new DatabaseSync(file);
    raw.exec("PRAGMA journal_mode = WAL;");
    raw.exec(`
      CREATE TABLE IF NOT EXISTS generation_tasks (
        id TEXT PRIMARY KEY, prompt TEXT NOT NULL, duration INTEGER NOT NULL,
        aspect TEXT NOT NULL, mode TEXT NOT NULL, model TEXT,
        status TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0,
        video_url TEXT, image_name TEXT, provider_task_id TEXT, error TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, user_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_created ON generation_tasks(created_at);
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL, salt TEXT NOT NULL,
        credits INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE TABLE IF NOT EXISTS auth_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, purpose TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL,
        used_at TEXT, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, purpose, created_at);
      CREATE TABLE IF NOT EXISTS auth_rate_limits (
        key TEXT PRIMARY KEY, fail_count INTEGER NOT NULL DEFAULT 0,
        window_start TEXT NOT NULL, blocked_until TEXT, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mail_jobs (
        id TEXT PRIMARY KEY, to_email TEXT NOT NULL, purpose TEXT NOT NULL,
        subject TEXT NOT NULL, body_text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT, created_at TEXT NOT NULL, sent_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_mail_jobs_to ON mail_jobs(to_email, purpose, created_at);
      CREATE TABLE IF NOT EXISTS image_tasks (
        id TEXT PRIMARY KEY, prompt TEXT NOT NULL DEFAULT '',
        aspect TEXT NOT NULL DEFAULT '9:16', speed TEXT NOT NULL DEFAULT 'relax',
        action TEXT NOT NULL DEFAULT 'generate', source_task_id TEXT,
        source_index INTEGER, mode TEXT NOT NULL DEFAULT 'mock',
        status TEXT NOT NULL DEFAULT 'queued', provider_task_id TEXT,
        images_json TEXT, error TEXT, user_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_image_tasks_user ON image_tasks(user_id, created_at);
      CREATE TABLE IF NOT EXISTS moderation_logs (
        id TEXT PRIMARY KEY, category TEXT NOT NULL, entry TEXT NOT NULL,
        prompt_preview TEXT NOT NULL DEFAULT '', prompt_length INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_moderation_created ON moderation_logs(created_at);
      CREATE TABLE IF NOT EXISTS hot_prompts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, rank INTEGER NOT NULL,
        title TEXT NOT NULL, category TEXT NOT NULL, prompt TEXT NOT NULL,
        tag TEXT, uses INTEGER NOT NULL DEFAULT 0, model_id TEXT,
        duration INTEGER, aspect TEXT, camera TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        author TEXT, source_url TEXT, poster_url TEXT, code TEXT
      );
    `);
    // 旧 SQLite 库没有 user_id 列时补列（新库建表已含，重复执行会报错，忽略）
    try { raw.exec("ALTER TABLE generation_tasks ADD COLUMN user_id TEXT;"); } catch { /* 已有该列 */ }
    try { raw.exec("ALTER TABLE users ADD COLUMN email_verified_at TEXT;"); } catch { /* 已有该列 */ }
    try { raw.exec("ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1;"); } catch { /* 已有该列 */ }
    try { raw.exec("ALTER TABLE sessions ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1;"); } catch { /* 已有该列 */ }
    try { raw.exec("CREATE INDEX IF NOT EXISTS idx_tasks_user ON generation_tasks(user_id, created_at);"); } catch { /* 忽略 */ }
    const count = raw.prepare("SELECT COUNT(*) AS n FROM hot_prompts").get() as { n: number };
    if (!count || count.n === 0) {
      const insert = raw.prepare(
        `INSERT INTO hot_prompts
         (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      );
      for (const h of HOT_PROMPTS_FALLBACK) {
        insert.run(h.rank, h.title, h.category, h.prompt, h.tag, h.uses, h.modelId,
          h.duration, h.aspect, h.camera, 1, h.author, h.sourceUrl, h.posterUrl, h.code);
      }
    }
    type Stmt = PreparedStatementLike & { __sql: string; __values: unknown[] };
    return {
      prepare(sql: string): PreparedStatementLike {
        const stmt: Stmt = {
          __sql: sql, __values: [],
          bind(...v: unknown[]) { stmt.__values = v; return stmt; },
          async run() { return raw.prepare(sql).run(...stmt.__values); },
          async first<T>() { return (raw.prepare(sql).get(...stmt.__values) as T) ?? null; },
          async all<T>() { return { results: raw.prepare(sql).all(...stmt.__values) as T[] }; },
        };
        return stmt;
      },
      async batch(statements: PreparedStatementLike[]): Promise<unknown[]> {
        raw.exec("BEGIN");
        try {
          const out = statements.map((st) => {
            const s = st as Stmt;
            return raw.prepare(s.__sql).run(...s.__values);
          });
          raw.exec("COMMIT");
          return out;
        } catch (e) {
          try { raw.exec("ROLLBACK"); } catch { /* ignore */ }
          throw e;
        }
      },
    };
  } catch {
    return null;
  }
}

function getSqlite(): Promise<DatabaseLike | null> {
  globalStore.__i2vSqlite ??= openSqlite();
  return globalStore.__i2vSqlite;
}

// ---------- 后端选择：D1 优先，无绑定走 SQLite ----------

async function getBackend(): Promise<{ kind: DatabaseKind; db: DatabaseLike } | null> {
  // 显式设了 SQLITE_PATH（Docker 部署）时 SQLite 优先，避免本地影子 D1 绑定抢先
  if (typeof process !== "undefined" && process.env?.SQLITE_PATH) {
    const sqlite = await getSqlite();
    if (sqlite) return { kind: "sqlite", db: sqlite };
  }
  try {
    const ctx = await getCloudflareContext({ async: true });
    const env = ctx.env as { DB?: DatabaseLike } | undefined;
    if (env?.DB) return { kind: "d1", db: env.DB };
  } catch {
    // 非 Cloudflare 环境，继续走 SQLite
  }
  const sqlite = await getSqlite();
  return sqlite ? { kind: "sqlite", db: sqlite } : null;
}

export async function getDb(): Promise<DatabaseLike | null> {
  return (await getBackend())?.db ?? null;
}

export async function getDatabaseKind(): Promise<DatabaseKind | null> {
  return (await getBackend())?.kind ?? null;
}

export async function hasDatabase(): Promise<boolean> {
  return (await getBackend()) !== null;
}

export async function saveTaskToDb(task: Task, userId?: string | null, admission=false): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    const owner=userId ?? task.userId;
    const guarded=admission && owner && !owner.startsWith("guest:");
    const modern=guarded && await db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='disabled'").bind().first();
    const clause=guarded?" WHERE EXISTS(SELECT 1 FROM users WHERE id=?"+(modern?" AND disabled=0":"")+")": " WHERE 1";
    const extra=guarded?[owner]:[];
    const result=await db
      .prepare(
        `INSERT OR REPLACE INTO generation_tasks
         (id,prompt,duration,aspect,mode,model,status,progress,video_url,image_name,provider_task_id,error,created_at,updated_at,user_id)
         SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?${clause}`,
      )
      .bind(
        task.id, task.prompt, task.duration, task.aspect, task.mode,
        task.model ?? null, task.status, task.progress, task.videoUrl,
        task.imageName, task.providerTaskId, task.error,
        task.createdAt, task.updatedAt, userId ?? task.userId ?? null,...extra,
      )
      .run();
    return batchChanges(result)===1;
  } catch {return false;
    // 数据库不可用不影响生成主流程
  }
}

/** 登录用户的云端历史：最近 50 条生成任务（跨设备）。 */
export async function listUserTasks(userId: string): Promise<Task[]> {
  try {
    const db = await getDb();
    if (!db) return [];
    const { results } = await db
      .prepare(
        "SELECT * FROM generation_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
      )
      .bind(userId)
      .all<TaskRow>();
    return (results ?? []).map(rowToTask);
  } catch {
    return [];
  }
}

const TASK_COLUMNS: Record<string, string> = {
  prompt: "prompt",
  duration: "duration",
  aspect: "aspect",
  mode: "mode",
  model: "model",
  status: "status",
  progress: "progress",
  videoUrl: "video_url",
  imageName: "image_name",
  providerTaskId: "provider_task_id",
  error: "error",
  createdAt: "created_at",
};

export async function updateTaskInDb(id: string, patch: Partial<Task>): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [key, column] of Object.entries(TASK_COLUMNS)) {
      if (key in patch) {
        sets.push(`${column} = ?`);
        values.push((patch as Record<string, unknown>)[key] ?? null);
      }
    }
    sets.push("updated_at = ?");
    values.push(new Date().toISOString(), id);
    await db
      .prepare(`UPDATE generation_tasks SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...values)
      .run();
  } catch {
    // 同上，静默兜底
  }
}

interface TaskRow {
  id: string;
  prompt: string;
  duration: number;
  aspect: string;
  mode: string;
  model: string | null;
  status: string;
  progress: number;
  video_url: string | null;
  image_name: string | null;
  provider_task_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  user_id?: string | null;
}

function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    prompt: row.prompt ?? "",
    duration: Number.isSafeInteger(row.duration) && row.duration >= 4 && row.duration <= 30 ? row.duration : 5,
    aspect: ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "adaptive"].includes(row.aspect) ? row.aspect : "9:16",
    mode: (["mock", "kling", "seedance", "apimodels", "bailian"].includes(row.mode) ? row.mode : "mock") as TaskMode,
    status: (["queued", "processing", "completed", "failed"].includes(row.status)
      ? row.status
      : "processing") as TaskStatus,
    progress: typeof row.progress === "number" ? row.progress : 0,
    videoUrl: row.video_url ?? null,
    imageName: row.image_name ?? null,
    providerTaskId: row.provider_task_id ?? null,
    model: row.model ?? undefined,
    error: row.error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    userId: row.user_id ?? null,
  };
}

export async function getTaskFromDb(id: string): Promise<Task | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const row = await db
      .prepare("SELECT * FROM generation_tasks WHERE id = ?")
      .bind(id)
      .first<TaskRow>();
    return row ? rowToTask(row) : null;
  } catch {
    return null;
  }
}

interface HotPromptRow {
  rank: number;
  title: string;
  category: string;
  prompt: string;
  tag: string | null;
  uses: number | null;
  model_id: string | null;
  duration: number | null;
  aspect: string | null;
  camera: string | null;
  author?: string | null;
  source_url?: string | null;
  poster_url?: string | null;
  code?: string | null;
}

function mapHotPrompt(row: HotPromptRow): HotPrompt {
  return {
    rank: row.rank,
    code: row.code ?? `HOT-${row.rank}`,
    title: row.title,
    category: row.category,
    author: row.author ?? "",
    sourceUrl: row.source_url ?? "",
    posterUrl: row.poster_url?.startsWith("/posters/") ? "" : (row.poster_url ?? ""),
    prompt: (row.prompt ?? "").slice(0, 5000),
    duration: row.duration && row.duration >= 4 && row.duration <= 30 ? row.duration : 10,
    aspect: row.aspect && ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "adaptive"].includes(row.aspect) ? row.aspect : "9:16",
    uses: row.uses ?? 0,
    tag: row.tag ?? "GitHub热门",
    modelId: row.model_id && /^(eva-|xpivot-|happywan)/.test(row.model_id) ? row.model_id : "eva-muse-video-2",
    camera: row.camera ?? "",
  };
}

/** 读热门提示词（D1 或 SQLite）；无数据库/出错返回 null，空表返回 []，由调用方决定兜底。 */
export async function listHotPrompts(limit = 24): Promise<HotPrompt[] | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    try {
      const { results } = await db
        .prepare(
          `SELECT rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,
                  author,source_url,poster_url,code
           FROM hot_prompts WHERE enabled = 1 ORDER BY rank ASC LIMIT ?`,
        )
        .bind(limit)
        .all<HotPromptRow>();
      return (results ?? []).map(mapHotPrompt);
    } catch {
      // 旧 D1 表还没有 author/source_url/poster_url/code 列（migration 未跑）时降级查询
      const { results } = await db
        .prepare(
          `SELECT rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera
           FROM hot_prompts WHERE enabled = 1 ORDER BY rank ASC LIMIT ?`,
        )
        .bind(limit)
        .all<HotPromptRow>();
      return (results ?? []).map(mapHotPrompt);
    }
  } catch {
    return null;
  }
}

// ---------- MJ 出图任务（image_tasks，见 migrations/0003_image.sql） ----------

export interface ImageTask {
  id: string; prompt: string; aspect: string; speed: string;
  action: string; sourceTaskId: string | null; sourceIndex: number | null;
  mode: string; status: string; providerTaskId: string | null;
  images: string[]; error: string | null; userId: string | null;
  createdAt: string; updatedAt: string;
}

interface ImageTaskRow {
  id: string; prompt: string; aspect: string; speed: string; action: string;
  source_task_id: string | null; source_index: number | null; mode: string;
  status: string; provider_task_id: string | null; images_json: string | null;
  error: string | null; user_id: string | null;
  created_at: string; updated_at: string;
}

function mapImageTask(row: ImageTaskRow): ImageTask {
  let images: string[] = [];
  try { const p = JSON.parse(row.images_json ?? "[]"); if (Array.isArray(p)) images = p.filter((x) => typeof x === "string"); } catch { /* 坏 JSON 当空 */ }
  return {
    id: row.id, prompt: row.prompt ?? "", aspect: row.aspect, speed: row.speed,
    action: row.action, sourceTaskId: row.source_task_id ?? null,
    sourceIndex: row.source_index ?? null, mode: row.mode, status: row.status,
    providerTaskId: row.provider_task_id ?? null, images,
    error: row.error ?? null, userId: row.user_id ?? null,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export async function saveImageTask(t: ImageTask, admission=false): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    const owner=t.userId;
    const guarded=admission && owner && !owner.startsWith("guest:");
    const modern=guarded && await db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='disabled'").bind().first();
    const clause=guarded?" WHERE EXISTS(SELECT 1 FROM users WHERE id=?"+(modern?" AND disabled=0":"")+")": " WHERE 1";
    const extra=guarded?[owner]:[];
    const result=await db.prepare(
      `INSERT INTO image_tasks
       (id,prompt,aspect,speed,action,source_task_id,source_index,mode,status,provider_task_id,images_json,error,user_id,created_at,updated_at)
       SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?${clause}
       ON CONFLICT(id) DO UPDATE SET prompt=excluded.prompt,aspect=excluded.aspect,speed=excluded.speed,
        action=excluded.action,source_task_id=excluded.source_task_id,source_index=excluded.source_index,
        mode=excluded.mode,status=excluded.status,provider_task_id=excluded.provider_task_id,
        images_json=excluded.images_json,error=excluded.error,user_id=excluded.user_id,
        updated_at=excluded.updated_at`,
    ).bind(t.id, t.prompt, t.aspect, t.speed, t.action, t.sourceTaskId, t.sourceIndex,
      t.mode, t.status, t.providerTaskId, JSON.stringify(t.images), t.error, t.userId,
      t.createdAt, t.updatedAt,...extra).run();
    return batchChanges(result)===1;
  } catch {return false; /* 数据库不可用不影响出图主流程 */ }
}

export async function getImageTask(id: string): Promise<ImageTask | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const row = await db.prepare("SELECT * FROM image_tasks WHERE id = ?").bind(id).first<ImageTaskRow>();
    return row ? mapImageTask(row) : null;
  } catch { return null; }
}

export async function updateImageTask(id: string, patch: Partial<ImageTask>): Promise<void> {
  const cur = await getImageTask(id);
  if (!cur) return;
  await saveImageTask({ ...cur, ...patch, id, updatedAt: new Date().toISOString() });
}

export async function listUserImageTasks(userId: string): Promise<ImageTask[]> {
  try {
    const db = await getDb();
    if (!db) return [];
    const { results } = await db.prepare(
      "SELECT * FROM image_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
    ).bind(userId).all<ImageTaskRow>();
    return (results ?? []).map(mapImageTask);
  } catch { return []; }
}


// ---------- 内容审核拦截日志（moderation_logs，见 migrations/0005_moderation.sql） ----------
// 只存类别/入口/时间与脱敏截断预览，不存完整提示词原文。

export interface ModerationLog {
  id: string; category: string; entry: string;
  promptPreview: string; promptLength: number; createdAt: string;
}

async function ensureModerationTable(db: DatabaseLike): Promise<void> {
  if ((await getDatabaseKind()) === "d1") return;
  try {
    await db.prepare(
      `CREATE TABLE IF NOT EXISTS moderation_logs (
        id TEXT PRIMARY KEY, category TEXT NOT NULL, entry TEXT NOT NULL,
        prompt_preview TEXT NOT NULL DEFAULT '', prompt_length INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL)`,
    ).run();
  } catch { /* 已存在忽略 */ }
}

export async function saveModerationLog(category: string, entry: string, prompt: string): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await ensureModerationTable(db);
    const preview = `${prompt.slice(0, 8)}***（共 ${prompt.length} 字，已脱敏截断）`;
    await db.prepare(
      "INSERT INTO moderation_logs (id,category,entry,prompt_preview,prompt_length,created_at) VALUES (?,?,?,?,?,?)",
    ).bind(crypto.randomUUID(), category, entry, preview, prompt.length, new Date().toISOString()).run();
  } catch { /* 日志失败不影响拦截本身 */ }
}

export async function listModerationLogs(limit = 50): Promise<ModerationLog[]> {
  try {
    const db = await getDb();
    if (!db) return [];
    await ensureModerationTable(db);
    const { results } = await db.prepare(
      "SELECT id,category,entry,prompt_preview,prompt_length,created_at FROM moderation_logs ORDER BY created_at DESC LIMIT ?",
    ).bind(limit).all<{ id: string; category: string; entry: string; prompt_preview: string; prompt_length: number; created_at: string }>();
    return (results ?? []).map((r) => ({
      id: r.id, category: r.category, entry: r.entry,
      promptPreview: r.prompt_preview ?? "", promptLength: r.prompt_length ?? 0,
      createdAt: r.created_at,
    }));
  } catch { return []; }
}
