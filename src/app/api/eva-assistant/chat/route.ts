import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { bindings } from "@/lib/paid-env";
import { creditsToCostFen, refundOnce } from "@/lib/eva-budget";
import { evaChat, evaChatStream, evaLlmModel, evaLlmPriceKnown, evaLlmRealEnabled, evaLlmVerified, saleCreditsFromMicro } from "@/lib/eva-llm";
import { validIdempotencyKey, requestFingerprint } from "@/lib/eva-idempotency.ts";
import { ceilDiv, yuanToMicro } from "@/lib/money.ts";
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
  const rawHist0 = Array.isArray(body.messages) ? body.messages : [];
  const normalizedMessages = rawHist0.slice(-20)
    .filter((m): m is { role: string; content: string } =>
      !!m && typeof m === "object" &&
      ((m as { role?: unknown }).role === "user" || (m as { role?: unknown }).role === "assistant") &&
      typeof (m as { content?: unknown }).content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  const sendMessages = normalizedMessages.length ? normalizedMessages : [{ role: "user", content: message }];
  const mod = moderatePrompt(sendMessages.map((m) => m.content).join("\n"));
  if (mod.blocked) return NextResponse.json({ error: mod.message, code: "moderation_blocked" }, { status: 400 });
  // Charge sale price (cost x1.8) up front, refund on upstream
  // failure. Per-call models fixed; token models by estimated tokens.
  // Ceil to 0.1 credit, single-charge minimum 0.1 credit.
  const rawHist = normalizedMessages;
  const histChars = normalizedMessages.reduce((n, m) => n + m.content.length, 0);
  const estIn = Math.max(message.length, histChars);
  const estMicro = def.yuanPerCall !== null
    ? yuanToMicro(def.yuanPerCall)
    : ceilDiv(yuanToMicro(def.inputYuanPerM!) * estIn + yuanToMicro(def.outputYuanPerM!) * 1000, 1_000_000);
  const credits = saleCreditsFromMicro(estMicro);
  const db = bindings()?.DB;
  if (!db || !user) return NextResponse.json({ error: "服务未就绪" }, { status: 503 });
  const idem = validIdempotencyKey(req.headers.get("Idempotency-Key"));
  if (!idem) return NextResponse.json({ error: "缺少有效请求编号", code: "IDEMPOTENCY_KEY_REQUIRED" }, { status: 400 });
  const fingerprint = await requestFingerprint({ business: "llm", model, message, messages: rawHist });
  const existing = await db.prepare("SELECT * FROM eva_calls WHERE user_id=? AND business='llm' AND idempotency_key=?")
    .bind(user.id, idem).first<Record<string, unknown>>().catch(() => null);
  if (existing) {
    if (existing.request_fingerprint !== fingerprint)
      return NextResponse.json({ error: "请求编号已用于不同内容", code: "idempotency_conflict" }, { status: 409 });
    if (existing.state === "succeeded" && existing.result_json)
      return NextResponse.json(JSON.parse(String(existing.result_json)));
    if (existing.state === "failed_refunded")
      return NextResponse.json({ error: "上游调用失败，已退积分", code: "EVA_UPSTREAM_FAILED" }, { status: 502 });
    return NextResponse.json({ error: "相同请求处理中，请勿重复提交", code: "duplicate_in_progress" }, { status: 409 });
  }
  const ref = "eva-llm-" + crypto.randomUUID();
  try {
    await db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,request_fingerprint,estimated_cost_micro,created_at,updated_at)
      VALUES(?,?,'llm',?,?,?,?,?,?,?,?)`)
      .bind(ref, user.id, model, idem, credits, creditsToCostFen(credits), fingerprint, estMicro, new Date().toISOString(), new Date().toISOString()).run();
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE") || msg.includes("unique")) return NextResponse.json({ error: "重复提交，已拦截未重复扣费", code: "duplicate" }, { status: 409 });
    if (msg.includes("unverified")) return NextResponse.json({ error: "该模型未开放或次数已用完，未扣积分", code: "EVA_MODEL_UNVERIFIED" }, { status: 503 });
    if (msg.includes("budget")) return NextResponse.json({ error: "EVA 预算已用完，未扣积分", code: "EVA_BUDGET" }, { status: 429 });
    if (msg.includes("balance")) return NextResponse.json({ error: "可用积分不足", credits }, { status: 402 });
    console.error(JSON.stringify({ event: "eva_llm_insert_failed", error: msg.slice(0, 200) }));
    return NextResponse.json({ error: "服务暂时不可用，未扣积分", code: "EVA_DB_UNAVAILABLE" }, { status: 503 });
  }
  if (body.stream === true) {
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (o: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
        let text = ""; let usage: Record<string, number> | null = null;
        try {
          for await (const ev of evaChatStream(model, sendMessages)) {
            if ("delta" in ev && ev.delta) { text += ev.delta; send({ delta: ev.delta }); }
            if ("usage" in ev && ev.usage) usage = ev.usage as Record<string, number>;
          }
          if (!text.trim()) throw Error("empty_result");
          const usageMicro = def.yuanPerCall !== null ? yuanToMicro(def.yuanPerCall)
            : (!usage || (usage.prompt_tokens == null && usage.completion_tokens == null)) ? estMicro
            : ceilDiv(yuanToMicro(def.inputYuanPerM!) * (usage.prompt_tokens ?? 0) + yuanToMicro(def.outputYuanPerM!) * (usage.completion_tokens ?? 0), 1_000_000);
          const payload = { text, usage, credits };
          await db.prepare(`UPDATE eva_calls SET state='succeeded',actual_cost_fen=NULL,estimated_cost_micro=?,result_json=?,prompt_tokens=?,completion_tokens=?,total_tokens=?,updated_at=? WHERE id=?`)
            .bind(usageMicro, JSON.stringify(payload), usage?.prompt_tokens ?? null, usage?.completion_tokens ?? null, usage?.total_tokens ?? null, new Date().toISOString(), ref).run()
            .catch(async () => { await db.prepare("UPDATE eva_calls SET state='delivery_pending',result_json=?,error='record_write_failed',updated_at=? WHERE id=?").bind(JSON.stringify(payload), new Date().toISOString(), ref).run().catch(() => {}); });
          send({ done: true, credits });
        } catch {
          if (text) {
            // Partial output delivered: never auto-refund (Codex B3).
            await db.prepare("UPDATE eva_calls SET state='delivery_pending',error='stream_interrupted',updated_at=? WHERE id=?").bind(new Date().toISOString(), ref).run().catch(() => {});
            send({ error: "回复中断，结果待核对，请勿重复提交", code: "STREAM_INTERRUPTED" });
          } else {
            const refunded = await refundOnce(db, user.id, ref, credits, model);
            await db.prepare("UPDATE eva_calls SET state=?,updated_at=? WHERE id=?").bind(refunded ? "failed_refunded" : "refund_pending", new Date().toISOString(), ref).run().catch(() => {});
            send({ error: refunded ? "上游调用失败，已退积分" : "上游调用失败，退款待核对", code: refunded ? "EVA_UPSTREAM_FAILED" : "REFUND_PENDING" });
          }
        }
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
  }
  try {
    const r = await evaChat(model, sendMessages);
    const usage = (r.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    if (!r.text.trim()) throw Error("empty_result"); // empty = no charge
    // Estimated cost from usage stays in estimated_cost_micro;
    // actual_cost_fen remains NULL until EVA billing confirms it.
    const usageMicro = def.yuanPerCall !== null
      ? yuanToMicro(def.yuanPerCall)
      : (usage.prompt_tokens == null && usage.completion_tokens == null)
        ? estMicro
        : ceilDiv(yuanToMicro(def.inputYuanPerM!) * (usage.prompt_tokens ?? 0)
          + yuanToMicro(def.outputYuanPerM!) * (usage.completion_tokens ?? 0), 1_000_000);
    const payload = { text: r.text, usage: r.usage, credits };
    try {
      await db.prepare(`UPDATE eva_calls SET state='succeeded',actual_cost_fen=NULL,estimated_cost_micro=?,result_json=?,
        prompt_tokens=?,completion_tokens=?,total_tokens=?,updated_at=? WHERE id=?`)
        .bind(usageMicro, JSON.stringify(payload), usage.prompt_tokens ?? null, usage.completion_tokens ?? null, usage.total_tokens ?? null, new Date().toISOString(), ref).run();
    } catch (e) {
      console.error(JSON.stringify({ event: "eva_llm_delivery_pending", ref, error: String(e).slice(0, 200) }));
      await db.prepare("UPDATE eva_calls SET state='delivery_pending',result_json=?,error='record_write_failed',updated_at=? WHERE id=?")
        .bind(JSON.stringify(payload), new Date().toISOString(), ref).run().catch(() => {});
      return NextResponse.json({ ...payload, record_pending: true });
    }
    return NextResponse.json(payload);
  } catch {
    const refunded = await refundOnce(db, user.id, ref, credits, model);
    try {
      await db.prepare("UPDATE eva_calls SET state=?,updated_at=? WHERE id=?")
        .bind(refunded ? "failed_refunded" : "refund_pending", new Date().toISOString(), ref).run();
    } catch (e) {
      console.error(JSON.stringify({ event: "eva_llm_delivery_pending", ref, error: String(e).slice(0, 200) }));
      await db.prepare("UPDATE eva_calls SET state='delivery_pending',error='record_write_failed',updated_at=? WHERE id=?")
        .bind(new Date().toISOString(), ref).run().catch(() => {});
    }
    return NextResponse.json({ error: refunded ? "上游调用失败，已退积分" : "上游调用失败，退款待核对，请联系站长", code: refunded ? "EVA_UPSTREAM_FAILED" : "REFUND_PENDING" }, { status: 502 });
  }
}
export const POST = privateApi(handlePOST);
