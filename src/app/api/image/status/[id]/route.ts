import { privateApi } from "@/lib/private-api";
import {owns} from "@/lib/ownership";
import {getCurrentUser} from "@/lib/auth";
// GET /api/image/status/[id]：查询 MJ 出图任务状态。
// 真实模式向 BeatAPI 轮询并把结果写回库；演示模式直接返回占位图。
import { NextRequest, NextResponse } from "next/server";
import { getImageTask, updateImageTask } from "@/lib/db";
import { getMjTask, MjError } from "@/lib/mj";
import { publicImageTask } from "@/lib/image-tasks";
import { bindings } from "@/lib/paid-env";
import { readableUpstreamError } from "@/lib/upstream-error.ts";

export const dynamic = "force-dynamic";

async function handleGET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const task = await getImageTask(id);
  const user=await getCurrentUser(_req);
  if (!task || !await owns(_req,user,task)) return NextResponse.json({ error: "任务不存在" }, { status: 404 });
  if (task.mode === "mock" || task.mode === "eva" || task.status === "succeeded" || task.status === "failed" || !task.providerTaskId) {
    const pub = publicImageTask(task);
    if (task.mode === "eva" && task.status === "failed") {
      const row = await bindings()?.DB.prepare(
        "SELECT c.error FROM image_tasks i JOIN eva_calls c ON c.id=i.eva_call_id WHERE i.id=?")
        .bind(id).first<{ error: string | null }>().catch(() => null);
      pub.error = readableUpstreamError(row?.error ?? task.error);
    }
    return NextResponse.json(pub);
  }
  try {
    const r = await getMjTask(task.providerTaskId);
    const patch = { status: r.status, images: r.images.length ? r.images : task.images, error: r.error };
    await updateImageTask(id, patch);
    return NextResponse.json({ ...publicImageTask({ ...task, ...patch }), pollAfterSeconds: r.pollAfterSeconds });
  } catch (e) {
    if (e instanceof MjError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.httpStatus >= 500 ? 502 : e.httpStatus });
    }
    console.error("GET /api/image/status 出错：", e);
    return NextResponse.json({ error: "查询状态失败，请稍后重试" }, { status: 500 });
  }
}

export const GET = privateApi(handleGET);
