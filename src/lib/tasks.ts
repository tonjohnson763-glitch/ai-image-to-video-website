// 任务存储（MVP / Cloudflare 演示版）
// Cloudflare Workers 没有可写文件系统，多个请求也可能落到不同 isolate，
// 所以这里用进程内 Map，而不是以前的 data/tasks.json 文件存储。
// 为了让演示模式跨 isolate 也能查到任务，任务 id 里编码了创建时间
// （mock.<创建时间毫秒>.<随机串>；kling.<providerTaskId 的 base64url>.<创建时间毫秒>），
// getTask 在 Map 里找不到时可以从 id 还原一个任务壳，状态再由
// /api/status/[id] 按时间戳（演示）或实时查询可灵（真实）算出来。
// 注意：Map 仍只是演示用——重启/回收后 prompt 等详情会丢，正式版必须换
// D1 / KV / Supabase 等持久化存储，并做按用户隔离、鉴权和备份。

export type TaskStatus = "queued" | "processing" | "completed" | "failed";
export type TaskMode = "mock" | "kling" | "seedance" | "apimodels" | "bailian" | "xpivot";

export interface Task {
  id: string;
  prompt: string;
  duration: 5 | 10;
  aspect: "9:16" | "16:9";
  mode: TaskMode;
  status: TaskStatus;
  progress: number;
  videoUrl: string | null;
  imageName: string | null;
  providerTaskId: string | null;
  model?: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  /** 登录用户 id；游客任务为 null/undefined。 */
  userId?: string | null;
}

const globalStore = globalThis as typeof globalThis & { __i2vTasks?: Map<string, Task> };
const store: Map<string, Task> = (globalStore.__i2vTasks ??= new Map());

function toBase64Url(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function fromBase64Url(text: string): string | null {
  try {
    return Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8") || null;
  } catch { return null; }
}

export function createTask(input: {
  prompt: string; duration: 5 | 10; aspect: "9:16" | "16:9";
  mode: TaskMode; imageName: string | null; providerTaskId?: string | null;
  model?: string;
}): Task {
  const createdMs = Date.now();
  const now = new Date(createdMs).toISOString();
  const providerTaskId = input.providerTaskId ?? null;
  const id = input.mode === "mock"
    ? `mock.${createdMs}.${crypto.randomUUID()}`
    : providerTaskId
      ? `${input.mode}.${toBase64Url(providerTaskId)}.${createdMs}`
      : `${input.mode}.${createdMs}.${crypto.randomUUID()}`;
  const task: Task = {
    id, prompt: input.prompt, duration: input.duration, aspect: input.aspect,
    mode: input.mode, status: providerTaskId ? "processing" : "queued",
    progress: providerTaskId ? 5 : 0, videoUrl: null, imageName: input.imageName,
    providerTaskId, model: input.model, error: null, createdAt: now, updatedAt: now,
  };
  store.set(id, task);
  if (store.size > 200) {
    for (const key of [...store.keys()].slice(0, store.size - 200)) store.delete(key);
  }
  return task;
}

function shell(id: string, mode: TaskMode, createdMs: number, providerTaskId: string | null): Task | null {
  if (!Number.isFinite(createdMs) || createdMs <= 0) return null;
  const createdAt = new Date(createdMs).toISOString();
  return { id, prompt: "", duration: 5, aspect: "9:16", mode,
    status: "processing", progress: mode === "mock" ? 0 : 5, videoUrl: null,
    imageName: null, providerTaskId, error: null, createdAt, updatedAt: createdAt };
}

function taskFromId(id: string): Task | null {
  const parts = id.split(".");
  if (parts[0] === "mock" && parts.length >= 3) return shell(id, "mock", Number(parts[1]), null);
  if ((parts[0] === "kling" || parts[0] === "seedance" || parts[0] === "apimodels" || parts[0] === "bailian") && parts.length === 3) {
    const providerTaskId = fromBase64Url(parts[1]);
    return providerTaskId ? shell(id, parts[0], Number(parts[2]), providerTaskId) : null;
  }
  return null;
}

export function getTask(id: string): Task | null {
  return store.get(id) ?? taskFromId(id);
}

export function updateTask(id: string, patch: Partial<Task>): Task | null {
  const current = store.get(id) ?? taskFromId(id);
  if (!current) return null;
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  store.set(id, next);
  return next;
}

/** 当天已创建的任务数（仅本 isolate 内的粗粒度兜底；真正限流要等账号系统）。 */
export function countTasksToday(): number {
  const today = new Date().toISOString().slice(0, 10);
  let count = 0;
  for (const task of store.values()) if (task.createdAt.slice(0, 10) === today) count += 1;
  return count;
}
