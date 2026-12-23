// POST /api/generate：接收图片 + 提示词，创建一个生成任务。
// 请求：multipart/form-data，字段 image（图片文件）、prompt、duration（5|10）、aspect（9:16|16:9）
// 返回：{ id, mode: "mock" | "kling", status }
// 之后前端用 GET /api/status/[id] 轮询进度。
// 免费版限额说明：浏览器端用 localStorage 每天限 3 次（见首页）；
// 服务端这里只做一个很粗的兜底——全站每天超过 200 个任务就拒绝，
// 防止被刷爆。真正按用户限流要等账号系统 + D1/KV/Supabase 上线；服务端计数仅本 isolate 内有效。

import { NextRequest, NextResponse } from "next/server";
import { countTasksToday, createTask, updateTask } from "@/lib/tasks";
import { isKlingConfigured, submitImage2Video } from "@/lib/kling";
import { isSeedanceConfigured, submitSeedance } from "@/lib/seedance";
import { isApimodelsConfigured, submitApimodelsSeedance } from "@/lib/apimodels";
import { isBailianConfigured, submitBailianWan } from "@/lib/bailian";
import { VIDEO_MODELS } from "@/lib/models";
import { saveModerationLog, saveTaskToDb } from "@/lib/db";
import { moderatePrompt, moderateUploadedImage } from "@/lib/moderation";
import { getCurrentUser, requireVerified } from "@/lib/auth";

// 允许的图片上限 10MB；超过时 Next 会直接拒绝请求体。
export const maxDuration = 60;

const DAILY_SERVER_CAP = 200;

export async function POST(req: NextRequest) {
  try {
    if (countTasksToday() >= DAILY_SERVER_CAP) {
      return NextResponse.json(
        { error: "今日全站生成量已满，请明天再试" },
        { status: 429 },
      );
    }

    // 登录用户任务绑定 user_id 进云端历史；游客保持原样（每天 3 次浏览器限额）
    const user = await getCurrentUser(req).catch(() => null);
    const form = await req.formData();
    const image = form.get("image");
    const prompt = String(form.get("prompt") ?? "").trim();
    const negativePrompt = String(form.get("negativePrompt") ?? "").trim();
    const durationRaw = String(form.get("duration") ?? "5");
    const aspectRaw = String(form.get("aspect") ?? "9:16");
    const modelId = String(form.get("model") ?? "seedance-2.5");
    const modelDef = VIDEO_MODELS.find((m) => m.id === modelId) ?? VIDEO_MODELS[0];

    if (!prompt) {
      return NextResponse.json({ error: "请填写画面描述（提示词）" }, { status: 400 });
    }
    if (prompt.length > 500) {
      return NextResponse.json({ error: "提示词不能超过 500 字" }, { status: 400 });
    }
    if (negativePrompt.length > 200) {
      return NextResponse.json({ error: "负面提示词不能超过 200 字" }, { status: 400 });
    }
    const duration = durationRaw === "10" ? 10 : 5;
    const aspect = aspectRaw === "16:9" ? "16:9" : "9:16";
    if (!(image instanceof File) || image.size === 0) {
      return NextResponse.json({ error: "请先上传一张图片" }, { status: 400 });
    }
    // 内容审核（演示模式同样生效）：命中直接拦截，不建任务、不扣费。
    const mod = moderatePrompt(prompt);
    if (mod.blocked) {
      await saveModerationLog(mod.category!, "video-generate", prompt);
      return NextResponse.json(
        { error: mod.message, code: "moderation_blocked", category: mod.category, categoryLabel: mod.categoryLabel },
        { status: 400 },
      );
    }
    // 上传图片：基础校验（类型/大小）；内容识别未接入，见 moderation.ts 说明。
    const imgMod = await moderateUploadedImage(image);
    if (!imgMod.ok) {
      return NextResponse.json({ error: imgMod.error ?? "图片校验未通过" }, { status: 400 });
    }

    // 按所选模型选后端：配了对应密钥才真生成，否则演示模式（不花钱）。
    // Seedance 优先 APIMODELS 聚合（便宜、支付宝充值），无 Key 时火山官方备用。
    const mode =
      modelDef.provider === "seedance" && isApimodelsConfigured() ? "apimodels"
      : modelDef.provider === "seedance" && isSeedanceConfigured() ? "seedance"
      : modelDef.provider === "kling" && isKlingConfigured() ? "kling"
      : modelDef.provider === "wan" && isBailianConfigured() ? "bailian"
      : "mock";
    if (mode !== "mock") {
      // 真实付费模型：必须登录且邮箱已验证（未验证/游客限制敏感操作）
      const gate = requireVerified(user);
      if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
    }
    if (mode === "mock") {
      // 演示模式：只建任务，进度由状态接口按创建时间现算，不用定时器。
      const task = createTask({
        prompt, duration: duration as 5 | 10, aspect: aspect as "9:16" | "16:9",
        mode, imageName: image.name, model: modelDef.id,
      });
      await saveTaskToDb(task, user?.id ?? null);
      return NextResponse.json({ id: task.id, mode, model: modelDef.id, status: task.status });
    }

    // 真实模式（未实测）：先提交可灵拿到 providerTaskId，再建本地任务，
    // 这样任务 id 里能编码 providerTaskId，状态查询不依赖后台轮询/同一 isolate。
    try {
      const buf = Buffer.from(await image.arrayBuffer());
      const providerTaskId = mode === "apimodels"
        ? await submitApimodelsSeedance({
            imageBase64: buf.toString("base64"), imageMime: image.type || "image/jpeg",
            prompt, duration: duration as 5 | 10,
            flash: modelDef.id.includes("flash"),
          })
        : mode === "bailian"
        ? await submitBailianWan({
            imageBase64: buf.toString("base64"), imageMime: image.type || "image/jpeg",
            prompt, duration: duration as 5 | 10, negativePrompt,
          })
        : mode === "seedance"
        ? await submitSeedance({
            imageBase64: buf.toString("base64"), imageMime: image.type || "image/jpeg",
            prompt, duration: duration as 5 | 10, aspect: aspect as "9:16" | "16:9",
            flash: modelDef.id.includes("flash"),
          })
        : await submitImage2Video({
            imageBase64: buf.toString("base64"),
            prompt, duration: duration as 5 | 10, aspect: aspect as "9:16" | "16:9",
            negativePrompt,
          });
      const task = createTask({
        prompt, duration: duration as 5 | 10, aspect: aspect as "9:16" | "16:9",
        mode, imageName: image.name, providerTaskId, model: modelDef.id,
      });
      await saveTaskToDb(task, user?.id ?? null);
      return NextResponse.json({ id: task.id, mode, model: modelDef.id, status: task.status });
    } catch (e) {
      const task = createTask({
        prompt, duration: duration as 5 | 10, aspect: aspect as "9:16" | "16:9",
        mode, imageName: image.name, model: modelDef.id,
      });
      const failedTask = updateTask(task.id, {
        status: "failed",
        error: e instanceof Error ? e.message : "提交给模型服务时出错",
      });
      await saveTaskToDb(failedTask ?? task, user?.id ?? null);
      return NextResponse.json({ id: task.id, mode, status: "failed" });
    }
  } catch (e) {
    console.error("POST /api/generate 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}
