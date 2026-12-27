import { privateApi } from "@/lib/private-api";
import {demoIdentity,disabled} from "@/lib/ownership";
// POST /api/image/generate：MJ V8.2 出图（第三方 BeatAPI 接口）。
// 请求 JSON：{ prompt, aspect_ratio: "9:16"|"1:1"|"16:9", speed: "relax"|"fast" }
// 无 BEATAPI_API_KEY 时演示模式：直接返回 4 张占位图并标注 demo:true。
// 有密钥时创建 BeatAPI 任务，前端轮询 GET /api/image/status/[id]（约 1-2 分钟）。
// 游客可用（每天 3 次为前端 localStorage 计数，服务端暂不强校验，正式收费前补）；
// 登录用户任务绑定 user_id 进云端历史。

import { NextRequest, NextResponse } from "next/server";
import { createMjGenerate, isMjConfigured, MjError, type MjSpeed } from "@/lib/mj";
import { saveImageTask, saveModerationLog } from "@/lib/db";
import { moderatePrompt } from "@/lib/moderation";
import { demoImages, newImageTask, publicImageTask } from "@/lib/image-tasks";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ASPECTS = ["9:16", "1:1", "16:9"];

async function handlePOST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const prompt = String(body.prompt ?? "").trim();
    const aspect = ASPECTS.includes(String(body.aspect_ratio)) ? String(body.aspect_ratio) : "9:16";
    const speed: MjSpeed = body.speed === "fast" ? "fast" : "relax";
    if (!prompt) return NextResponse.json({ error: "请填写提示词" }, { status: 400 });
    if (prompt.length > 1000) return NextResponse.json({ error: "提示词不能超过 1000 字" }, { status: 400 });

    // 内容审核（演示模式同样生效）：命中直接拦截，不建任务、不扣费。
    const mod = moderatePrompt(prompt);
    if (mod.blocked) {
      await saveModerationLog(mod.category!, "image-generate", prompt);
      return NextResponse.json(
        { error: mod.message, code: "moderation_blocked", category: mod.category, categoryLabel: mod.categoryLabel },
        { status: 400 },
      );
    }

    const user = await getCurrentUser(req).catch(() => null);

    if(await disabled(user)) return NextResponse.json({error:"账号已禁用"},{status:403});
    if (!isMjConfigured() || process.env.MJ_ENABLED !== "true") {
      const identity=await demoIdentity(req,user);
      const task = newImageTask({
        prompt, aspect, speed, mode: "mock", status: "succeeded",
        images: demoImages(prompt, aspect), userId:identity.id,
      });
      await saveImageTask(task);
      const response=NextResponse.json(publicImageTask(task));
      if(identity.cookie) response.headers.append("Set-Cookie",identity.cookie);
      return response;
    }

    const gate = requireVerified(user);
    if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
    if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
    try {
      const providerTaskId = await createMjGenerate({ prompt, aspectRatio: aspect, speed });
      const task = newImageTask({
        prompt, aspect, speed, mode: "mj", status: "processing",
        providerTaskId, userId: user?.id ?? null,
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
    console.error("POST /api/image/generate 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}

export const POST = privateApi(handlePOST);
