// GET /api/status/[id]：查询一个任务的状态。
// 返回：{ id, status, progress, videoUrl, error, prompt, duration, aspect, mode, createdAt }
// status：queued / processing / completed / failed

import { NextRequest, NextResponse } from "next/server";
import { getTask } from "@/lib/tasks";


// 注意：本版 Next.js 里动态路由的 params 是 Promise，必须 await。
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const task = getTask(id);
  if (!task) {
    return NextResponse.json({ error: "找不到这个任务" }, { status: 404 });
  }
  return NextResponse.json({
    id: task.id,
    status: task.status,
    progress: task.progress,
    videoUrl: task.videoUrl,
    error: task.error,
    prompt: task.prompt,
    duration: task.duration,
    aspect: task.aspect,
    mode: task.mode,
    createdAt: task.createdAt,
  });
}
