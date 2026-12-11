// POST /api/generate：接收图片 + 提示词，创建一个生成任务。
// 请求：multipart/form-data，字段 image（图片文件）、prompt、duration（5|10）、aspect（9:16|16:9）
// 返回：{ id, mode: "mock" | "kling", status }
// 之后前端用 GET /api/status/[id] 轮询进度。
// 免费版限额说明：浏览器端用 localStorage 每天限 3 次（见首页）；
// 服务端这里只做一个很粗的兜底——全站每天超过 200 个任务就拒绝，
// 防止被刷爆。真正按用户限流要等账号系统 + Supabase 上线。

import { NextRequest, NextResponse } from "next/server";
import { countTasksToday, createTask, updateTask } from "@/lib/tasks";
import { getMode, submitImage2Video, startKlingPolling } from "@/lib/kling";
import { startMockSimulation } from "@/lib/mock";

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

    const form = await req.formData();
    const image = form.get("image");
    const prompt = String(form.get("prompt") ?? "").trim();
    const durationRaw = String(form.get("duration") ?? "5");
    const aspectRaw = String(form.get("aspect") ?? "9:16");

    if (!prompt) {
      return NextResponse.json({ error: "请填写画面描述（提示词）" }, { status: 400 });
    }
    if (prompt.length > 500) {
      return NextResponse.json({ error: "提示词不能超过 500 字" }, { status: 400 });
    }
    const duration = durationRaw === "10" ? 10 : 5;
    const aspect = aspectRaw === "16:9" ? "16:9" : "9:16";
    if (!(image instanceof File) || image.size === 0) {
      return NextResponse.json({ error: "请先上传一张图片" }, { status: 400 });
    }
    if (!image.type.startsWith("image/")) {
      return NextResponse.json({ error: "上传的文件不是图片" }, { status: 400 });
    }
    if (image.size > 10 * 1024 * 1024) {
      return NextResponse.json({ error: "图片不能超过 10MB" }, { status: 400 });
    }

    const mode = getMode();
    const task = createTask({
      prompt,
      duration: duration as 5 | 10,
      aspect: aspect as "9:16" | "16:9",
      mode,
      imageName: image.name,
    });

    if (mode === "mock") {
      // 演示模式：不调任何外部接口，只模拟进度。
      startMockSimulation(task.id);
      return NextResponse.json({ id: task.id, mode, status: task.status });
    }

    // 真实模式：把图片转成原始 base64（去掉 data: 前缀）提交给可灵。
    try {
      const buf = Buffer.from(await image.arrayBuffer());
      const base64 = buf.toString("base64");
      const providerTaskId = await submitImage2Video({
        imageBase64: base64,
        prompt,
        duration: duration as 5 | 10,
        aspect: aspect as "9:16" | "16:9",
      });
      updateTask(task.id, {
        status: "processing",
        progress: 5,
        providerTaskId,
      });
      startKlingPolling(task.id, providerTaskId);
    } catch (e) {
      updateTask(task.id, {
        status: "failed",
        error: e instanceof Error ? e.message : "提交给可灵时出错",
      });
    }
    return NextResponse.json({ id: task.id, mode, status: "processing" });
  } catch (e) {
    console.error("POST /api/generate 出错：", e);
    return NextResponse.json({ error: "服务器出错，请稍后重试" }, { status: 500 });
  }
}
