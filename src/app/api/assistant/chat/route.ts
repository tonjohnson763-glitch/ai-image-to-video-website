import { privateApi } from "@/lib/private-api";
// POST /api/assistant/chat：助手页 DeepSeek 真对话。
// body: { messages: [{role:"user"|"assistant", content}], deepThink?: boolean, system?: string }
// 无 DEEPSEEK_API_KEY 时返回 { demo: true }，前端回退本地模板并提示演示模式。
// 限流：游客 20 条/IP/天（Worker 内存软限流，重启清零）。

import { NextResponse } from "next/server";
import { chatDeepSeek, isDeepSeekConfigured, DeepSeekError, type ChatMsg } from "@/lib/deepseek";
import { moderatePrompt } from "@/lib/moderation";
import { saveModerationLog } from "@/lib/db";

export const dynamic = "force-dynamic";

const DAILY_LIMIT = 20;
const hits = new Map<string, { day: string; count: number }>();

function rateLimited(ip: string): boolean {
  const day = new Date().toISOString().slice(0, 10);
  const cur = hits.get(ip);
  if (!cur || cur.day !== day) {
    hits.set(ip, { day, count: 1 });
    return false;
  }
  cur.count += 1;
  return cur.count > DAILY_LIMIT;
}

async function handlePOST(req: Request) {
  let body: { messages?: unknown; deepThink?: unknown; system?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求格式不对" }, { status: 400 });
  }
  const raw = Array.isArray(body.messages) ? body.messages : [];
  const messages: ChatMsg[] = [];
  for (const m of raw.slice(-12)) {
    const r = (m as { role?: unknown })?.role;
    const c = (m as { content?: unknown })?.content;
    if ((r === "user" || r === "assistant") && typeof c === "string" && c.trim()) {
      messages.push({ role: r, content: c.trim().slice(0, 2000) });
    }
  }
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return NextResponse.json({ error: "没有可发送的消息" }, { status: 400 });
  }
  // 内容审核（演示模式同样生效，先于演示回退）：命中直接拦截。
  const lastUser = messages[messages.length - 1].content;
  const mod = moderatePrompt(lastUser);
  if (mod.blocked) {
    await saveModerationLog(mod.category!, "assistant-chat", lastUser);
    return NextResponse.json(
      { error: mod.message, code: "moderation_blocked", category: mod.category, categoryLabel: mod.categoryLabel },
      { status: 400 },
    );
  }
  if (!isDeepSeekConfigured()) {
    return NextResponse.json({ demo: true, error: "演示模式：未配置 DeepSeek 密钥，已用本地模板" });
  }
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json({ error: `今日免费对话已达 ${DAILY_LIMIT} 条上限，明天再来` }, { status: 429 });
  }
  try {
    const { text, model } = await chatDeepSeek(messages, {
      deepThink: body.deepThink === true,
      system: typeof body.system === "string" ? body.system : undefined,
    });
    return NextResponse.json({ text, model });
  } catch (e) {
    if (e instanceof DeepSeekError) {
      return NextResponse.json({ error: e.message }, { status: e.httpStatus });
    }
    return NextResponse.json({ error: "助手暂时不可用，请稍后重试" }, { status: 502 });
  }
}

export const POST = privateApi(handlePOST);
