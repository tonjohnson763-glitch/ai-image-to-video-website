import {touchActivity} from '@/lib/activity';
import { privateApi } from "@/lib/private-api";
import {demoIdentity,disabled} from "@/lib/ownership";
// POST /api/image/generate：MJ V8.2 出图（第三方 BeatAPI 接口）。
// 请求 JSON：{ prompt, aspect_ratio: "9:16"|"1:1"|"16:9", speed: "relax"|"fast" }
// 无 BEATAPI_API_KEY 时演示模式：直接返回 4 张占位图并标注 demo:true。
// P0-01: 旧 BeatAPI 真实调用已关死（不走积分账本），本接口只返回演示占位图。
// 游客可用（每天 3 次为前端 localStorage 计数，服务端暂不强校验，正式收费前补）；
// 登录用户任务绑定 user_id 进云端历史。

import { NextRequest, NextResponse } from "next/server";
import type { MjSpeed } from "@/lib/mj";
import { saveImageTask, saveModerationLog } from "@/lib/db";
import { moderatePrompt } from "@/lib/moderation";
import { demoImages, newImageTask, publicImageTask } from "@/lib/image-tasks";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ASPECTS = ["9:16", "1:1", "16:9"];

async function handlePOST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req).catch(() => null);
    if(!user && /(?:^|;\s*)i2v-session=/.test(req.headers.get('cookie')??''))return Response.json({error:'请重新登录'},{status:401});
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const prompt = String(body.prompt ?? "").trim();
    const aspect = ASPECTS.includes(String(body.aspect_ratio)) ? String(body.aspect_ratio) : "9:16";
    const speed: MjSpeed = body.speed === "fast" ? "fast" : "relax";
    if (!prompt) return NextResponse.json({ error: "请填写提示词" }, { status: 400 });
    if (prompt.length > 5000) return NextResponse.json({ error: "提示词不能超过 5000 字" }, { status: 400 });

    // 内容审核（演示模式同样生效）：命中直接拦截，不建任务、不扣费。
    const mod = moderatePrompt(prompt);
    if (mod.blocked) {
      await saveModerationLog(mod.category!, "image-generate", prompt);
      return NextResponse.json(
        { error: mod.message, code: "moderation_blocked", category: mod.category, categoryLabel: mod.categoryLabel },
        { status: 400 },
      );
    }

    if(user)await touchActivity(user.id);

    if(await disabled(user)) return NextResponse.json({error:"账号已禁用"},{status:403});
    // P0-01 (2026-12-28): the legacy BeatAPI MJ path never entered the
    // unified credit ledger (no hold/settle/refund/budget), so it is
    // hard-disabled regardless of BEATAPI_API_KEY / MJ_ENABLED. This
    // endpoint only serves demo placeholder images; real image
    // generation goes through /api/gen/image.
    const identity=await demoIdentity(req,user);
    const task = newImageTask({
      prompt, aspect, speed, mode: "mock", status: "succeeded",
      images: demoImages(prompt, aspect), userId:identity.id,
    });
    if(await saveImageTask(task,true)===false)return NextResponse.json({error:"无法保存任务，请重新登录"},{status:403});
    const response=NextResponse.json(publicImageTask(task));
    if(identity.cookie) response.headers.append("Set-Cookie",identity.cookie);
    return response;
  } catch (e) {
    console.error("POST /api/image/generate 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}

export const POST = privateApi(handlePOST);
