// GET /api/history：登录用户的云端生成历史（最近 50 条，跨设备）。
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listUserTasks } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const tasks = await listUserTasks(user.id);
  return NextResponse.json({
    items: tasks.map((t) => ({
      id: t.id,
      prompt: t.prompt,
      duration: t.duration,
      aspect: t.aspect,
      mode: t.mode,
      model: t.model ?? null,
      status: t.status,
      progress: t.progress,
      videoUrl: t.videoUrl,
      error: t.error,
      createdAt: t.createdAt,
    })),
  });
}
