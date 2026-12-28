import { privateApi } from "@/lib/private-api";
import { resources, storage } from "@/lib/paid-env";
import { deleteUserImageHistory } from "@/lib/history-delete";
// GET /api/image/history：登录用户的 MJ 出图云端历史（最近 50 条）。
// DELETE /api/image/history?id=：删除本人一条记录及 B2 图片，幂等。
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { listUserImageTasks } from "@/lib/db";
import { publicImageTask } from "@/lib/image-tasks";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const tasks = await listUserImageTasks(user.id);
  return NextResponse.json({ items: tasks.map(publicImageTask) });
}

async function handleDELETE(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "缺少记录 id" }, { status: 400 });
  const db = resources()?.DB;
  if (!db) return NextResponse.json({ error: "历史记录暂不可用" }, { status: 503 });
  const { deleted } = await deleteUserImageHistory(db, storage(), user.id, id);
  return NextResponse.json({ ok: true, deleted });
}

export const GET = privateApi(handleGET);
export const DELETE = privateApi(handleDELETE);
