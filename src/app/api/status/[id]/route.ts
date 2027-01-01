import { videoRange } from "@/lib/video-range";
import { privateApi } from "@/lib/private-api";
// GET /api/status/[id]：查询一个任务的状态。
// 演示模式：按创建时间现算进度（约 25 秒完成），不用后台定时器。
// 真实模式：每次轮询实时查询一次可灵，不用后台轮询循环（未实测，无密钥）。
// 返回：{ id, status, progress, videoUrl, error, prompt, duration, aspect, mode, createdAt }

import { NextRequest, NextResponse } from "next/server";
import { getTask, updateTask, type Task } from "@/lib/tasks";
import { mockState } from "@/lib/mock";
import { queryKlingTask } from "@/lib/kling";
import { querySeedanceTask } from "@/lib/seedance";
import { queryApimodelsTask } from "@/lib/apimodels";
import { getCurrentUser } from "@/lib/auth";
import { owns } from "@/lib/ownership";
import { deliveryReady, resources, storage } from "@/lib/paid-env";
import { getTaskFromDb, updateTaskInDb } from "@/lib/db";
import { publicModelId } from "@/lib/public-model";

const KLING_TIMEOUT_MS = 600_000; // 10 分钟

/** 失败原因脱敏展示：只留上游 message，去 request id，限长。 */
function failedError(reason: string | null): string {
  const base = "生成失败，积分已退还";
  if (!reason) return base;
  const m = reason.match(/"message"\s*:\s*"([^"]{1,200})"/);
  const detail = (m?.[1] ?? "")
    .replace(/\s*\(request id:[^)]*\)/i, "")
    .replace(/Bearer\s+\S+/gi, "")
    .trim()
    .slice(0, 160);
  return detail ? `${base}（${detail}）` : base;
}

function respond(task: Task) {
  return NextResponse.json({
    id: task.id,
    status: task.status,
    progress: task.progress,
    videoUrl: task.videoUrl,
    error: task.error,
    prompt: task.prompt,
    duration: task.duration,
    aspect: task.aspect,
    mode: task.mode === "mock" ? "mock" : "real",
    model: task.model ? publicModelId(task.model) : null,
    createdAt: task.createdAt,
  });
}

/** 更新内存任务并同步到数据库（D1/SQLite，无数据库时静默兜底）。 */
async function persist(id: string, patch: Partial<Task>, fallback: Task): Promise<Task> {
  const mem = updateTask(id, patch);
  // 内存里只有从 id 还原的任务壳（prompt 为空）时用数据库记录打底，避免覆盖完整字段
  const next = mem && mem.prompt ? mem : { ...fallback, ...patch };
  await updateTaskInDb(id, patch);
  return next;
}

// 注意：本版 Next.js 里动态路由的 params 是 Promise，必须 await。
async function handleGET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id.startsWith("bailian.")) return new Response(null, { status: 404 });
  if (id.startsWith("hw-") || id.startsWith("xp-") || (id.startsWith("eva-") || id.startsWith("kl-"))) {
    const user = await getCurrentUser(_req);
    const env = resources();
    if (user && !(await deliveryReady(env.DB).catch(() => false)))
      return new Response(null, { status: 503 });
    const job =
      user &&
      env.DB &&
      (await env.DB.prepare(
        "SELECT state,created,resolution,duration,aspect,video_expires_at,provider,model_id,reason FROM wan_jobs WHERE id=? AND user_id=?",
      )
        .bind(id, user.id)
        .first<{
          state: string;
          resolution: string; duration: number; aspect: string;
          created: number;
          video_expires_at: number | null;
          provider: string; model_id: string; reason: string | null;
        }>());
    if (!job) return new Response(null, { status: 404 });
    const complete = job.state === "completed";
    const expired = complete && (!job.video_expires_at || job.video_expires_at * 1000 <= Date.now());
    if (_req.nextUrl.searchParams.has("download")) {
      if (expired) return new Response(null, { status: 410 });
      if (!complete) return new Response(null, { status: 404 });
      const store = storage();
      const range = _req.headers.get("range");
      // SPEED-E: Range playback (seek / resume / fast first frame).
      const part = range && store ? await videoRange(store, id + ".mp4", range) : undefined;
      if (part !== undefined) {
        if (!part) return new Response(null, { status: 404 });
        const headers: Record<string, string> = {
          "Content-Type": "video/mp4", "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        };
        if (part.contentRange) headers["Content-Range"] = part.contentRange;
        if (part.contentLength) headers["Content-Length"] = part.contentLength;
        return new Response(part.status === 416 ? null : part.body,
          { status: part.status === 206 || part.status === 416 ? part.status : 200, headers });
      }
      const file = await store?.get(id + ".mp4");
      if (!file) return new Response(null, { status: 404 });
      return new Response(file.body, {
        headers: {
          "Content-Type": "video/mp4", "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return NextResponse.json({
      id,
      mode: "real",
      model: publicModelId(job.provider === "xpivot" ? (job.model_id === "xpivot-seedance-mini" ? "xpivot-seedance-mini-480" : job.model_id?.startsWith("xpivot-seedance25-") ? job.model_id : "xpivot-seedance-480") : job.provider === "eva" ? job.model_id : job.resolution === "720P" ? "happywan-720" : "happywan480"),
      duration: job.duration,
      aspect: job.aspect,
      status:
        job.state === "unknown"
          ? "unknown"
          : complete || job.state === "failed"
            ? job.state
            : "processing",
      // SPEED-A: real stage instead of a fixed 45%.
      stage: job.state,
      stageText:
        job.state === "queued" ? "已排队，等待提交…"
        : job.state === "sending" ? "已提交到模型，等待生成…"
        : job.state === "copying" ? "生成完成，正在转存…"
        : job.state === "unknown" ? "结果待确认，积分仍冻结，请勿重复提交"
        : complete ? "生成完成"
        : job.state === "failed" ? "生成失败，积分已退还"
        : "生成中，通常 3-12 分钟…",
      elapsedSeconds: Math.max(0, Math.floor(Date.now() / 1000 - job.created)),
      progress: complete ? 100
        : job.state === "queued" ? 5
        : job.state === "sending" ? 10
        : job.state === "copying" ? 95
        : job.state === "failed" ? 0
        : Math.min(90, 15 + Math.floor(Math.max(0, Date.now() / 1000 - job.created) / 6)),
      createdAt: new Date(job.created * 1000).toISOString(),
      expiresAt: job.video_expires_at,
      videoUrl: complete && !expired ? `/api/status/${id}?download=1` : null,
      error: job.state === "failed" ? failedError(job.reason) : null,
    });
  }
  let task = getTask(id);
  // 内存里没有、或只有从 id 还原的任务壳（prompt 为空）时，先查数据库拿完整记录
  if (!task || !task.prompt) {
    const fromDb = await getTaskFromDb(id);
    if (fromDb) task = fromDb;
  }
  if (!task) {
    return NextResponse.json({ error: "找不到这个任务" }, { status: 404 });
  }
  const owner = await getCurrentUser(_req);
  if (!(await owns(_req, owner, task))) return new Response(null, { status: 404 });
  if (task.status === "completed" || task.status === "failed") return respond(task);

  if (task.mode === "mock") {
    const state = mockState(task.createdAt);
    return respond(await persist(id, state, task));
  }

  // 真实模式（未实测）：没有 providerTaskId 说明提交阶段就失败了。
  if (!task.providerTaskId) {
    const failed = { status: "failed" as const, error: task.error ?? "提交给可灵时出错" };
    return respond(await persist(id, failed, task));
  }
  const elapsed = Date.now() - new Date(task.createdAt).getTime();
  if (elapsed > KLING_TIMEOUT_MS) {
    const failed = { status: "failed" as const, error: "生成超时（10 分钟未返回结果），请重试" };
    return respond(await persist(id, failed, task));
  }
  try {
    const r =
      task.mode === "apimodels"
        ? await queryApimodelsTask(task.providerTaskId)
        : task.mode === "bailian"
          ? { status: "failed" as const, videoUrl: null, error: "旧任务不可用" }
          : task.mode === "seedance"
            ? await querySeedanceTask(task.providerTaskId, (task.model ?? "").includes("flash"))
            : await queryKlingTask(task.providerTaskId);
    if (r.status === "completed") {
      const done = {
        status: "completed" as const,
        progress: 100,
        videoUrl: r.videoUrl,
        error: r.videoUrl ? null : "模型服务返回成功但没有视频地址",
      };
      return respond(await persist(id, done, task));
    }
    if (r.status === "failed") {
      const failed = { status: "failed" as const, error: r.error ?? "生成失败" };
      return respond(await persist(id, failed, task));
    }
    // 还在生成：按已用时间估进度，最高 95%，真正完成才到 100%。
    const progress = Math.min(95, 5 + Math.floor((elapsed / KLING_TIMEOUT_MS) * 90));
    const processing = { status: "processing" as const, progress };
    return respond(await persist(id, processing, task));
  } catch (e) {
    const failed = {
      status: "failed" as const,
      error: e instanceof Error ? e.message : "查询模型任务时出错",
    };
    return respond(await persist(id, failed, task));
  }
}

export const GET = privateApi(handleGET);
