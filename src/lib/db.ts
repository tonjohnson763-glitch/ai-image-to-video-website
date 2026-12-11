// Cloudflare D1 数据库接入（binding: DB，库名 ai-image-to-video-db）。
// 本地 dev / 香港 Docker / 无绑定时 getDb() 返回 null，所有函数静默兜底不抛错，
// 网站继续用内存 Map + 静态热门提示词，行为与接数据库前一致。
// 表结构见 migrations/0001_init.sql。

import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Task, TaskMode, TaskStatus } from "@/lib/tasks";
import type { HotPrompt } from "@/lib/hot-prompts";

/** D1 的最小接口（不引入 @cloudflare/workers-types 依赖）。 */
interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<unknown>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}
interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
}

export async function getDb(): Promise<D1DatabaseLike | null> {
  try {
    const ctx = await getCloudflareContext({ async: true });
    const env = ctx.env as { DB?: D1DatabaseLike } | undefined;
    return env?.DB ?? null;
  } catch {
    return null;
  }
}

export async function hasDatabase(): Promise<boolean> {
  return (await getDb()) !== null;
}

export async function saveTaskToDb(task: Task): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db
      .prepare(
        `INSERT OR REPLACE INTO generation_tasks
         (id,prompt,duration,aspect,mode,model,status,progress,video_url,image_name,provider_task_id,error,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        task.id, task.prompt, task.duration, task.aspect, task.mode,
        task.model ?? null, task.status, task.progress, task.videoUrl,
        task.imageName, task.providerTaskId, task.error,
        task.createdAt, task.updatedAt,
      )
      .run();
  } catch {
    // 数据库不可用不影响生成主流程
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
}

export async function getTaskFromDb(id: string): Promise<Task | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const row = await db
      .prepare("SELECT * FROM generation_tasks WHERE id = ?")
      .bind(id)
      .first<TaskRow>();
    if (!row) return null;
    return {
      id: row.id,
      prompt: row.prompt ?? "",
      duration: row.duration === 10 ? 10 : 5,
      aspect: row.aspect === "16:9" ? "16:9" : "9:16",
      mode: (["mock", "kling", "seedance"].includes(row.mode) ? row.mode : "mock") as TaskMode,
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
    };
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
    posterUrl: row.poster_url ?? "",
    prompt: (row.prompt ?? "").slice(0, 500),
    duration: row.duration === 5 ? 5 : 10,
    aspect: row.aspect === "16:9" ? "16:9" : "9:16",
    uses: row.uses ?? 0,
    tag: row.tag ?? "GitHub热门",
    modelId: row.model_id ?? "seedance-2.5",
    camera: row.camera ?? "",
  };
}

/** 读 D1 热门提示词；无数据库/出错返回 null，空表返回 []，由调用方决定兜底。 */
export async function listHotPrompts(): Promise<HotPrompt[] | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    try {
      const { results } = await db
        .prepare(
          `SELECT rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,
                  author,source_url,poster_url,code
           FROM hot_prompts WHERE enabled = 1 ORDER BY rank ASC LIMIT 24`,
        )
        .all<HotPromptRow>();
      return (results ?? []).map(mapHotPrompt);
    } catch {
      // 旧表还没有 author/source_url/poster_url/code 列（migration 未跑）时降级查询
      const { results } = await db
        .prepare(
          `SELECT rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera
           FROM hot_prompts WHERE enabled = 1 ORDER BY rank ASC LIMIT 24`,
        )
        .all<HotPromptRow>();
      return (results ?? []).map(mapHotPrompt);
    }
  } catch {
    return null;
  }
}
