// HappyWan orders require verified accounts. Other video models remain demos.
import { NextRequest, NextResponse } from "next/server";
import { countTasksToday, createTask } from "@/lib/tasks";
import { validSpec } from "@/lib/bailian";
import { bindings, wanReady } from "@/lib/paid-env";
import { order } from "@/lib/paid";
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
      return NextResponse.json({ error: "今日全站生成量已满，请明天再试" }, { status: 429 });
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
    const modelDef = VIDEO_MODELS.find((m) => m.id === (modelId === "wan2.2" ? "happywan" : modelId));
    if (!modelDef) return NextResponse.json({ error: "未知模型" }, { status: 400 });

    const resolution = String(form.get("resolution") ?? (modelId === "happywan-720" ? "720P" : "480P"));
    if (
      modelDef.provider === "wan" &&
      (!validSpec(resolution, Number(durationRaw)) || durationRaw !== "5")
    )
      return NextResponse.json({ error: "仅支持 480P / 720P 固定 5 秒" }, { status: 400 });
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
        {
          error: mod.message,
          code: "moderation_blocked",
          category: mod.category,
          categoryLabel: mod.categoryLabel,
        },
        { status: 400 },
      );
    }
    // 上传图片：基础校验（类型/大小）；内容识别未接入，见 moderation.ts 说明。
    const imgMod = await moderateUploadedImage(image);
    if (!imgMod.ok) {
      return NextResponse.json({ error: imgMod.error ?? "图片校验未通过" }, { status: 400 });
    }

    const mode = modelDef.provider === "wan" && wanReady() ? "bailian" : "mock";
    if (mode === "bailian") {
      const gate = requireVerified(user);
      if (gate || !user)
        return NextResponse.json(
          { error: gate?.error, code: gate?.code },
          { status: gate?.status ?? 401 },
        );
      const key = req.headers.get("Idempotency-Key") ?? "";
      try {
        const job = await order(
          bindings()!,
          user.id,
          key,
          {
            imageBase64: Buffer.from(await image.arrayBuffer()).toString("base64"),
            imageMime: image.type,
            prompt,
            negativePrompt,
            resolution,
            duration: 5,
          },
          Number(form.get("expectedCredits")),
        );
        return NextResponse.json({ id: job.id, status: job.state, mode, credits: job.credits });
      } catch (e) {
        const errors: Record<string, [number, string]> = {
          invalid: [400, "缺少有效请求编号"],
          conflict: [409, "价格或请求已变更，请刷新确认"],
          budget: [429, "今日预算已用完"],
          balance: [402, "可用积分不足"],
        };
        const [status, error] = errors[e instanceof Error ? e.message : ""] ?? [503, "提交异常，请重试"];
        return NextResponse.json({ error }, { status });
      }
    }
    const task = createTask({
      prompt,
      duration,
      aspect,
      mode,
      imageName: image.name,
      model: modelDef.id,
    });
    await saveTaskToDb(task, user?.id ?? null);
    return NextResponse.json({ id: task.id, mode, model: modelDef.id, status: task.status });
  } catch {
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}
