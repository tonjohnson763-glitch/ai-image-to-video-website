import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { bindings } from "@/lib/paid-env";
import { creditsToCostFen, refundOnce } from "@/lib/eva-budget";
import { evaChat, evaLlmModel, evaLlmPriceKnown, evaLlmRealEnabled, evaLlmVerified, saleCredits } from "@/lib/eva-llm";
export const dynamic = "force-dynamic";
async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const model = String(body.model ?? "");
  const message = String(body.message ?? "").trim();
  if (!evaLlmModel(model)) return NextResponse.json({ error: "模型不存在" }, { status: 400 });
  if (!message || message.length > 4000) return NextResponse.json({ error: "消息为空或过长" }, { status: 400 });
  const def = evaLlmModel(model)!;
  if (!evaLlmVerified(model))
    return NextResponse.json({ error: "该模型协议待核实，暂未开放真实生成，未扣积分", code: "EVA_MODEL_UNVERIFIED" }, { status: 503 });
  if (!evaLlmPriceKnown(def))
    return NextResponse.json({ error: "该模型价格待核实，未开放收费", code: "EVA_LLM_PRICE_UNKNOWN" }, { status: 503 });
  if (!evaLlmRealEnabled()) return NextResponse.json({ error: "语言助手待开启，未扣积分", code: "EVA_LLM_DISABLED" }, { status: 503 });
  const user = await getCurrentUser(req).catch(() => null);
  const gate = requireVerified(user);
  if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
  if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
  const mod = moderatePrompt(message);
  if (mod.blocked) return NextResponse.json({ error: mod.message, code: "moderation_blocked" }, { status: 400 });
  // Charge sale price (cost x1.8) up front, refund on upstream
  // failure. Per-call models fixed; token models by estimated tokens.
  // Ceil to 0.1 credit, single-charge minimum 0.1 credit.
  const rawHist = Array.isArray(body.messages) ? body.messages : [];
  const histChars = rawHist.slice(-20).reduce((n, m) =>
    n + (m && typeof m === "object" && typeof (m as { content?: unknown }).content === "string"
      ? Math.min(4000, ((m as { content: string }).content).length) : 0), 0);
  const estIn = Math.max(message.length, histChars);
  const credits = def.yuanPerCall !== null
    ? saleCredits(def.yuanPerCall)
    : saleCredits((def.inputYuanPerM! * estIn + def.outputYuanPerM! * 1000) / 1e6);
  const db = bindings()?.DB;
  if (!db || !user) return NextResponse.json({ error: "服务未就绪" }, { status: 503 });
  const idem = (req.headers.get("Idempotency-Key") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || crypto.randomUUID();
  const ref = "eva-llm-" + crypto.randomUUID();
  try {
    await db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,created_at,updated_at)
      VALUES(?,?,'llm',?,?,?,?,?,?)`)
      .bind(ref, user.id, model, idem, credits, creditsToCostFen(credits), new Date().toISOString(), new Date().toISOString()).run();
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE") || msg.includes("unique")) return NextResponse.json({ error: "重复提交，已拦截未重复扣费", code: "duplicate" }, { status: 409 });
    if (msg.includes("unverified")) return NextResponse.json({ error: "该模型未开放或次数已用完，未扣积分", code: "EVA_MODEL_UNVERIFIED" }, { status: 503 });
    if (msg.includes("budget")) return NextResponse.json({ error: "EVA 预算已用完，未扣积分", code: "EVA_BUDGET" }, { status: 429 });
    return NextResponse.json({ error: "可用积分不足", credits }, { status: 402 });
  }
  try {
    const raw = Array.isArray(body.messages) ? body.messages : [];
    const history = raw.slice(-20)
      .filter((m): m is { role: string; content: string } =>
        !!m && typeof m === "object" &&
        ((m as { role?: unknown }).role === "user" || (m as { role?: unknown }).role === "assistant") &&
        typeof (m as { content?: unknown }).content === "string")
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
    const r = await evaChat(model, history.length ? history : [{ role: "user", content: message }]);
    const usage = (r.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    if (!r.text.trim()) throw Error("empty_result"); // empty = no charge
    const actualFen = def.yuanPerCall !== null
      ? Math.ceil(def.yuanPerCall * 100)
      : Math.ceil(((def.inputYuanPerM! * (usage.prompt_tokens ?? 0) + def.outputYuanPerM! * (usage.completion_tokens ?? 0)) / 1e6) * 100);
    await db.prepare(`UPDATE eva_calls SET state='succeeded',actual_cost_fen=?,
      prompt_tokens=?,completion_tokens=?,total_tokens=?,updated_at=? WHERE id=?`)
      .bind(actualFen, usage.prompt_tokens ?? null, usage.completion_tokens ?? null, usage.total_tokens ?? null, new Date().toISOString(), ref).run().catch(() => {});
    return NextResponse.json({ text: r.text, usage: r.usage, credits });
  } catch {
    const refunded = await refundOnce(db, user.id, ref, credits, model);
    await db.prepare("UPDATE eva_calls SET state=?,updated_at=? WHERE id=?")
      .bind(refunded ? "failed_refunded" : "refund_pending", new Date().toISOString(), ref).run().catch(() => {});
    return NextResponse.json({ error: refunded ? "上游调用失败，已退积分" : "上游调用失败，退款待核对，请联系站长", code: refunded ? "EVA_UPSTREAM_FAILED" : "REFUND_PENDING" }, { status: 502 });
  }
}
export const POST = privateApi(handlePOST);
