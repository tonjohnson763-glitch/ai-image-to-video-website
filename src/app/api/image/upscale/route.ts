import { privateApi } from "@/lib/private-api";
import {owns,disabled} from "@/lib/ownership";
// POST /api/image/upscale：放大 MJ 四格图中的一张（BeatAPI upscale，$0.02/次）。
// 请求 JSON：{ source_task_id: 本站任务 id, index: 1-4 }
// 演示模式返回对应占位图单张；真实模式创建 BeatAPI upscale 任务后轮询状态接口。
import { NextRequest, NextResponse } from "next/server";
import { getImageTask, saveImageTask } from "@/lib/db";
import { createMjUpscale, isMjConfigured, MjError } from "@/lib/mj";
import { demoImages, newImageTask, publicImageTask } from "@/lib/image-tasks";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handlePOST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const sourceId = String(body.source_task_id ?? "");
    const index = Number(body.index);
    if (!sourceId || !Number.isInteger(index) || index < 1 || index > 4) {
      return NextResponse.json({ error: "参数有误：需要 source_task_id 和 1-4 的 index" }, { status: 400 });
    }
    const source = await getImageTask(sourceId);
    const user=await getCurrentUser(req);
    if (!source || !await owns(req,user,source)) return NextResponse.json({ error: "原任务不存在" }, { status: 404 });
    if(await disabled(user)) return NextResponse.json({error:"账号已禁用"},{status:403});
    if (source.status !== "succeeded") {
      return NextResponse.json({ error: "原任务还没生成完成，不能放大" }, { status: 400 });
    }


    if (!isMjConfigured() || process.env.MJ_ENABLED !== "true" || source.mode === "mock") {
      const img = source.images[index - 1] ?? demoImages(source.prompt, source.aspect, 1)[0];
      const task = newImageTask({
        prompt: source.prompt, aspect: source.aspect, speed: source.speed,
        action: "upscale", sourceTaskId: source.id, sourceIndex: index,
        mode: "mock", status: "succeeded", images: [img], userId:source.userId,
      });
      await saveImageTask(task);
      return NextResponse.json(publicImageTask(task));
    }
    const gate = requireVerified(user);
    if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
    if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
    if (!source.providerTaskId) {
      return NextResponse.json({ error: "原任务缺少接口任务 ID，无法放大" }, { status: 400 });
    }
    try {
      const providerTaskId = await createMjUpscale(source.providerTaskId, index);
      const task = newImageTask({
        prompt: source.prompt, aspect: source.aspect, speed: source.speed,
        action: "upscale", sourceTaskId: source.id, sourceIndex: index,
        mode: "mj", status: "processing", providerTaskId, userId:source.userId,
      });
      await saveImageTask(task);
      return NextResponse.json(publicImageTask(task));
    } catch (e) {
      if (e instanceof MjError) {
        return NextResponse.json({ error: e.message, code: e.code }, { status: e.httpStatus >= 500 ? 502 : e.httpStatus });
      }
      throw e;
    }
  } catch (e) {
    console.error("POST /api/image/upscale 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}

export const POST = privateApi(handlePOST);
