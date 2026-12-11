// 任务存储（MVP 简化版）
// 注意：这只是免费版骨架用的本地 JSON 文件存储，存在 website/data/tasks.json。
// 正式上线前必须换成 Supabase / 数据库：文件存储不支持多实例、
// Vercel Serverless 下不可靠（每次调用可能落在不同实例、文件系统是临时的），
// 也没有按用户隔离、鉴权和备份。

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export type TaskStatus = "queued" | "processing" | "completed" | "failed";
export type TaskMode = "mock" | "kling";

export interface Task {
  id: string;
  prompt: string;
  duration: 5 | 10;
  aspect: "9:16" | "16:9";
  mode: TaskMode;
  status: TaskStatus;
  progress: number; // 0-100
  videoUrl: string | null;
  imageName: string | null;
  providerTaskId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

const DATA_DIR = path.join(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "tasks.json");

function readAll(): Task[] {
  try {
    if (!fs.existsSync(DATA_FILE)) return [];
    const raw = fs.readFileSync(DATA_FILE, "utf-8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Task[]) : [];
  } catch {
    return [];
  }
}

function writeAll(tasks: Task[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(tasks, null, 2), "utf-8");
}

export function createTask(input: {
  prompt: string;
  duration: 5 | 10;
  aspect: "9:16" | "16:9";
  mode: TaskMode;
  imageName: string | null;
}): Task {
  const now = new Date().toISOString();
  const task: Task = {
    id: randomUUID(),
    prompt: input.prompt,
    duration: input.duration,
    aspect: input.aspect,
    mode: input.mode,
    status: "queued",
    progress: 0,
    videoUrl: null,
    imageName: input.imageName,
    providerTaskId: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  };
  const tasks = readAll();
  tasks.unshift(task);
  writeAll(tasks.slice(0, 200)); // 只保留最近 200 条，防止文件无限变大
  return task;
}

export function getTask(id: string): Task | null {
  return readAll().find((t) => t.id === id) ?? null;
}

export function updateTask(id: string, patch: Partial<Task>): Task | null {
  const tasks = readAll();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx === -1) return null;
  tasks[idx] = { ...tasks[idx], ...patch, updatedAt: new Date().toISOString() };
  writeAll(tasks);
  return tasks[idx];
}

/** 当天已创建的任务数（服务端粗粒度限流用，MVP 仅作兜底，真正按用户限流要等账号系统）。 */
export function countTasksToday(): number {
  const today = new Date().toISOString().slice(0, 10);
  return readAll().filter((t) => t.createdAt.slice(0, 10) === today).length;
}
