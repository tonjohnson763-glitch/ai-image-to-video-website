import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { evaChat, evaLlmModel, evaLlmRealEnabled } from "@/lib/eva-llm";
export const dynamic = "force-dynamic";
async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const model = String(body.model ?? "");
  const message = String(body.message ?? "").trim();
  if (!evaLlmModel(model)) return NextResponse.json({ error: "模型不存在" }, { status: 400 });
  if (!message || message.length > 4000) return NextResponse.json({ error: "消息为空或过长" }, { status: 400 });
  if (!evaLlmRealEnabled()) return NextResponse.json({ error: "语言助手开关关闭，待接密钥开启", code: "EVA_LLM_DISABLED" }, { status: 503 });
  const user = await getCurrentUser(req).catch(() => null);
  const gate = requireVerified(user);
  if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
  if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
  const mod = moderatePrompt(message);
  if (mod.blocked) return NextResponse.json({ error: mod.message, code: "moderation_blocked" }, { status: 400 });
  try {
    const r = await evaChat(model, [{ role: "user", content: message }]);
    return NextResponse.json({ text: r.text, usage: r.usage });
  } catch { return NextResponse.json({ error: "上游调用失败" }, { status: 502 }); }
}
export const POST = privateApi(handlePOST);
