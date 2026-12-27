import { privateApi } from "@/lib/private-api";
// GET /api/image/history：登录用户的 MJ 出图云端历史（最近 50 条）。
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

export const GET = privateApi(handleGET);
