import { privateApi } from "@/lib/private-api";
import { deliveryReady, resources, storage } from "@/lib/paid-env";
import { deleteUserVideoHistory } from "@/lib/history-delete";
// GET /api/history：登录用户的云端生成历史（最近 50 条，跨设备）。
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listUserTasks } from "@/lib/db";
import { publicModelId } from "@/lib/public-model";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const tasks = await listUserTasks(user.id);
  const db = resources()?.DB;
  const ready = await deliveryReady(db).catch(() => null);
  if (ready === null) return NextResponse.json({ error: "历史记录暂不可用" }, { status: 503 });
  const paid =
    db && ready
      ? (
          await db
            .prepare(
              "SELECT id,created,resolution,duration,aspect,state,video_expires_at,provider,model_id,prompt FROM wan_jobs WHERE user_id=? ORDER BY created DESC LIMIT 50",
            )
            .bind(user.id)
            .all<{
              id: string;
              created: number;
              resolution: string; duration: number; aspect: string;
              state: string;
              video_expires_at: number | null;
              provider: string; model_id: string; prompt: string;
            }>()
        ).results
      : [];
  return NextResponse.json({
    items: [
      ...paid.map((t) => ({
        id: t.id,
        createdAt: new Date(t.created * 1000).toISOString(),
        expiresAt: t.video_expires_at,
        videoUrl:
          t.state === "completed" && t.video_expires_at && t.video_expires_at * 1000 > Date.now()
            ? `/api/status/${t.id}?download=1`
            : null,
        duration: t.duration,
        aspect: t.aspect,
        mode: "real",
        model: publicModelId(t.provider === "xpivot" ? (t.model_id === "xpivot-seedance-mini" ? "xpivot-seedance-mini-480" : t.model_id?.startsWith("xpivot-seedance25-") ? t.model_id : "xpivot-seedance-480") : t.provider === "eva" ? t.model_id : t.resolution === "720P" ? "happywan-720" : "happywan480"),
        prompt: t.prompt ?? "",
        status: t.state,
      })),
      ...tasks
        .filter((t) => t.mode !== "bailian" && t.mode !== "xpivot")
        .map((t) => ({
          id: t.id,
          prompt: t.prompt,
          duration: t.duration,
          aspect: t.aspect,
          mode: t.mode === "mock" ? "mock" : "real",
          model: t.model ? publicModelId(t.model) : null,
          status: t.status,
          progress: t.progress,
          videoUrl: t.videoUrl,
          error: t.error,
          createdAt: t.createdAt,
        })),
    ]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 50),
  });
}

// DELETE /api/history?id=：删除本人一条视频记录及存储对象，幂等。
async function handleDELETE(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "缺少记录 id" }, { status: 400 });
  const db = resources()?.DB;
  if (!db) return NextResponse.json({ error: "历史记录暂不可用" }, { status: 503 });
  const { deleted } = await deleteUserVideoHistory(db, storage(), user.id, id);
  return NextResponse.json({ ok: true, deleted });
}

export const GET = privateApi(handleGET);
export const DELETE = privateApi(handleDELETE);
