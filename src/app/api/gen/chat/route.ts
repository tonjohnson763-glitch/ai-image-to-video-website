import { validateImages, withImages } from "@/lib/chat-vision.ts";
import {touchActivity} from '@/lib/activity';
import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { saveModerationLog } from "@/lib/db";
import { bindings } from "@/lib/paid-env";
import { creditsToCostFen } from "@/lib/eva-budget";
import { evaChat, evaChatStream, evaLlmModel, evaLlmPriceKnown, evaLlmRealEnabled, evaLlmUpstreamUnavailable, evaLlmVerified, saleCreditsFromMicro } from "@/lib/eva-llm";
import { validIdempotencyKey, requestFingerprint } from "@/lib/eva-idempotency.ts";
import { sanitizeUpstreamDetail } from "@/lib/upstream-error.ts";
import { refundCall } from "@/lib/eva-settlement";
import { ceilDiv, yuanToMicro } from "@/lib/money.ts";
import { ASTRA_ID, inputPad, lengthBillingEnabled, outputCap } from "@/lib/eva-llm-policy.ts";
import { seedance26Preset } from "@/lib/seedance26-preset.ts";
export const dynamic = "force-dynamic";
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
    if(!user && /(?:^|;\s*)i2v-session=/.test(req.headers.get('cookie')??''))return Response.json({error:'请重新登录'},{status:401});
  if (Number(req.headers.get("content-length")) > 30 * 1024 * 1024)
    return NextResponse.json({ error: "请求过大" }, { status: 413 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown>;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "请求无效" }, { status: 400 });
  let model = String(body.model ?? "");
  // Older servers require "message". A lookup must fail closed during a rollback.
  const checkOnly = body.checkOnly === true;
  const message = String((checkOnly ? body.lookupMessage : body.message) ?? "").trim();
  if (!evaLlmModel(model)) return NextResponse.json({ error: "模型不存在" }, { status: 400 });
  if (!message || message.length > 4000) return NextResponse.json({ error: "消息为空或过长" }, { status: 400 });
  const def = evaLlmModel(model)!;
  model = def.id;
  if (evaLlmUpstreamUnavailable(model))
    return NextResponse.json({ error: "该模型暂不可用，未扣积分", code: "MODEL_UNAVAILABLE" }, { status: 503 });
  if (!evaLlmVerified(model))
    return NextResponse.json({ error: "该模型协议待核实，暂未开放真实生成，未扣积分", code: "MODEL_UNVERIFIED" }, { status: 503 });
  if (!evaLlmPriceKnown(def))
    return NextResponse.json({ error: "该模型价格待核实，未开放收费", code: "MODEL_LLM_PRICE_UNKNOWN" }, { status: 503 });
  if (!evaLlmRealEnabled(def)) return NextResponse.json({ error: "语言助手待开启，未扣积分", code: "MODEL_LLM_DISABLED" }, { status: 503 });
  if(user&&!checkOnly)await touchActivity(user.id);
  const gate = requireVerified(user);
  if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
  if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
  if (body.owner !== undefined && body.owner !== user?.id)
    return NextResponse.json({ error: "账号已切换，请重新登录" }, { status: 401 });
  const rawHist0 = Array.isArray(body.messages) ? body.messages : [];
  if (rawHist0.some(m => Array.isArray(m?.content)))
    return NextResponse.json({ error: "历史消息仅支持文字" }, { status: 400 });
  const normalizedMessages = rawHist0.slice(-20)
    .filter((m): m is { role: string; content: string } =>
      !!m && typeof m === "object" &&
      ((m as { role?: unknown }).role === "user" || (m as { role?: unknown }).role === "assistant") &&
      typeof (m as { content?: unknown }).content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  const preset = seedance26Preset(body.presetId);
  if (body.presetId !== undefined && !preset)
    return NextResponse.json({ error: "预设不存在，未扣积分" }, { status: 400 });
  const baseMessages = normalizedMessages.length ? normalizedMessages : [{ role: "user", content: message }];
  const images = await validateImages(model, checkOnly ? body.imageHashes : body.images, checkOnly).catch(() => null);
  const last = baseMessages.at(-1);
  if (!images || (checkOnly ? body.images : body.imageHashes) !== undefined ||
      (images.hashes.length && (last?.role !== "user" || last.content !== message || def.yuanPerCall !== null)))
    return NextResponse.json({ error: "模型不支持图片或图片参数无效" }, { status: 400 });
  // Server-side system injection; client system roles are filtered out above.
  const sendMessages = preset ? [{ role: "system", content: preset.system }, ...baseMessages] : baseMessages;
  const mod = moderatePrompt(sendMessages.map((m) => m.content).join("\n"));
  if (mod.blocked) {
    if (!checkOnly) await saveModerationLog(mod.category!, "gen-chat", message);
    return NextResponse.json({ error: mod.message, code: "moderation_blocked", category: mod.category, categoryLabel: mod.categoryLabel }, { status: 400 });
  }
  // Only freeze a ceiling. UTF-8 bytes plus chat framing give headroom
  // for multilingual tokenization. Never debit above the authorized hold.
  const rawHist = normalizedMessages;
  const estIn = new TextEncoder().encode(JSON.stringify(sendMessages)).length + 16 * sendMessages.length + inputPad(model)
    + images.urls.length * 16384; // Conservative per-image allowance, pending metering verification.
  const estMicro = def.yuanPerCall !== null
    ? yuanToMicro(def.yuanPerCall)
    : ceilDiv(yuanToMicro(def.inputYuanPerM!) * estIn + yuanToMicro(def.outputYuanPerM!) * outputCap(model), 1_000_000);
  const credits = saleCreditsFromMicro(estMicro);
  const db = bindings()?.DB;
  if (!db || !user) return NextResponse.json({ error: "服务未就绪" }, { status: 503 });
  const idem = validIdempotencyKey(req.headers.get("Idempotency-Key"));
  if (!idem) return NextResponse.json({ error: "缺少有效请求编号", code: "IDEMPOTENCY_KEY_REQUIRED" }, { status: 400 });
  const fingerprint = await requestFingerprint({ business: "llm", model, message, messages: rawHist, ...(images.hashes.length ? { imageHashes: images.hashes } : {}), presetId: preset ? String(body.presetId) : null });
  const existing = await db.prepare("SELECT * FROM eva_calls WHERE user_id=? AND business='llm' AND idempotency_key=?")
    .bind(user.id, idem).first<Record<string, unknown>>().catch(() => null);
  if (existing) {
    if (existing.request_fingerprint !== fingerprint)
      return NextResponse.json({ error: "请求编号已用于不同内容", code: "idempotency_conflict" }, { status: 409 });
    if (existing.state === "succeeded" && existing.result_json)
      return NextResponse.json(JSON.parse(String(existing.result_json)));
    if (existing.state === "delivery_pending" || existing.state === "refund_pending") {
      let deliveredText = "";
      try { deliveredText = String(JSON.parse(String(existing.result_json ?? "{}")).text ?? ""); } catch {}
      return NextResponse.json({ error: "回复已送达，积分待核对，可继续聊天", code: "REVIEW_PENDING", text: deliveredText, delivered: !!deliveredText, settlement: "pending" }, { status: 409 });
    }
    if (existing.state === "failed_refunded")
      return NextResponse.json({ error: "生成失败，已退积分", code: "MODEL_FAILED" }, { status: 502 });
    return NextResponse.json({ error: "相同请求处理中，请勿重复提交", code: "duplicate_in_progress" }, { status: 409 });
  }
  // A lookup miss (including unavailable storage) must never fall through to a hold.
  if (checkOnly)
    return NextResponse.json({ error: "暂未查到结果，请稍后核对", code: "REVIEW_PENDING" }, { status: 409 });
  const ref = "eva-llm-" + crypto.randomUUID();
  try {
    const nowSec = Math.floor(Date.now()/1000);
    await db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,request_fingerprint,estimated_cost_micro,created_at,updated_at,state,held_credits,policy_version,review_started_at,review_deadline_at)
      VALUES(?,?,'llm',?,?,?,?,?,?,?,?,'held',?,?,?,?)`)
      .bind(ref, user.id, model, idem, credits, creditsToCostFen(credits), fingerprint, estMicro, new Date().toISOString(), new Date().toISOString(), credits, model===ASTRA_ID?2:1, nowSec, nowSec+3600).run();
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE") || msg.includes("unique")) return NextResponse.json({ error: "重复提交，已拦截未重复扣费", code: "duplicate" }, { status: 409 });
    if (msg.includes("unverified")) return NextResponse.json({ error: "该模型未开放或次数已用完，未扣积分", code: "MODEL_UNVERIFIED" }, { status: 503 });
    if (msg.includes("budget")) return NextResponse.json({ error: "预算已用完，未扣积分", code: "MODEL_BUDGET" }, { status: 429 });
    if (msg.includes("balance")) return NextResponse.json({ error: "可用积分不足", credits }, { status: 402 });
    console.error("eva_llm_insert_failed");
    return NextResponse.json({ error: "提交结果待确认，请使用原请求重试", code: "MODEL_DB_UNAVAILABLE" }, { status: 503 });
  }

  const eligible=await db.prepare("SELECT id FROM users WHERE id=? AND disabled=0 AND email_verified_at IS NOT NULL").bind(user.id).first();
  if(!eligible){
    await refundCall(db,ref,"account_disabled");
    return NextResponse.json({error:"账号不可用"},{status:403});
  }
  type Usage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  const pending = async (reason: string, text: string) => {
    await db.prepare(`UPDATE eva_calls SET state='delivery_pending',error=COALESCE(first_error,?),first_error=COALESCE(first_error,?),last_error=?,usage_status=?,delivery_status='partial',result_json=?,updated_at=?,revision=revision+1
      WHERE id=? AND state='held'`).bind(reason, reason, reason, reason, JSON.stringify({ text }), new Date().toISOString(), ref)
      .run().catch(() => console.error(JSON.stringify({ event: "eva_review_write_failed", ref })));
    return { error: "回复已送达，积分待核对，可继续聊天", code: "REVIEW_PENDING", text, delivered: !!text, settlement: "pending" };
  };
  const settle = async (text: string, usage: Usage | null, finishReason: string | null = null) => {
    const input = usage?.prompt_tokens, output = usage?.completion_tokens;
    const valid = typeof input === "number" && typeof output === "number"
      && Number.isSafeInteger(input) && Number.isSafeInteger(output)
      && input > 0 && output > 0 && input <= 1_000_000 && output <= 1_000_000
      && (usage?.total_tokens == null || usage.total_tokens === input + output);
    if (def.yuanPerCall === null && !valid) return pending("usage_missing", text);
    const micro = def.yuanPerCall !== null ? estMicro : ceilDiv(
      yuanToMicro(def.inputYuanPerM!) * input! + yuanToMicro(def.outputYuanPerM!) * output!, 1_000_000);
    const actual = saleCreditsFromMicro(micro);
    // The settlement trigger prohibits debits above the hold. Absorb rare image overruns.
    const billed = images.urls.length ? Math.min(actual, credits) : actual;
    if (billed > credits) return pending("usage_over_hold", text);
    if (finishReason === "length" && model === ASTRA_ID && !lengthBillingEnabled())
      return pending("length_billing_disabled", text);
    const payload = { text, usage: valid ? { prompt_tokens: input, completion_tokens: output, total_tokens: input + output } : null,
      ...(actual > billed ? { capped: true } : {}), credits: billed, billedCredits: billed, heldCredits: credits,
      releasedCredits: Math.round((credits-billed)*10)/10, finishReason,
      delivery: finishReason === "length" ? "truncated" : "complete", settlement: "succeeded", balanceRefresh: true };
    try {
      const row = await db.prepare(`UPDATE eva_calls SET state='succeeded',billed_credits=?,estimated_cost_micro=?,
        result_json=?,prompt_tokens=?,completion_tokens=?,total_tokens=?,finish_reason=?,delivery_status=?,usage_status='actual',resolution_code='settled',updated_at=?,revision=revision+1
        WHERE id=? AND state='held' RETURNING id`)
        .bind(billed, micro, JSON.stringify(payload), valid ? input : null, valid ? output : null,
          valid ? input + output : null, finishReason, payload.delivery, new Date().toISOString(), ref).first();
      if (row) return payload;
    } catch {
      // Lost D1 response: never refund an already committed delivery.
      const saved = await db.prepare("SELECT result_json FROM eva_calls WHERE id=? AND state='succeeded'")
        .bind(ref).first<{result_json:string}>().catch(() => null);
      if (saved) return payload;
    }
    return pending("record_write_failed", text);
  };
  const failed = async (e?: unknown) => {
    const detail = images.urls.length ? "" : sanitizeUpstreamDetail(e instanceof Error ? e.message : String(e ?? ""));
    const refunded = await refundCall(db, ref, detail ? `upstream_failed:${detail}`.slice(0, 280) : "upstream_failed");
    return { error: refunded ? "生成失败，已退积分" : "生成失败，退款待核对",
      code: refunded ? "MODEL_FAILED" : "REFUND_PENDING" };
  };

  if (body.stream === true) {
    const enc = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream({
      cancel() { cancelled = true; },
      async start(controller) {
        const send = (o: unknown) => {
          if (!cancelled) controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
        };
        let text = "";
        let usage: Usage | null = null;
        let finishReason: string | null = null;
        try {
          for await (const ev of evaChatStream(model, withImages(sendMessages, images.urls))) {
            if (ev.delta) { text += ev.delta; send({ delta: ev.delta }); }
            if (ev.usage) usage = ev.usage;
            if ("finishReason" in ev && ev.finishReason) finishReason = ev.finishReason;
          }
          if (!text.trim()) throw Error("empty_result");
          const result = await settle(text, usage, finishReason);
          send("error" in result ? result : { done: true, credits: result.credits, billedCredits: result.billedCredits, heldCredits: result.heldCredits, releasedCredits: result.releasedCredits, delivery: result.delivery, finishReason: result.finishReason, settlement: "succeeded", balanceRefresh: true });
        } catch (e) {
          send(text.trim() ? await pending("stream_interrupted", text) : await failed(e));
        } finally {
          if (!cancelled) controller.close();
        }
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
  }
  try {
    const r = await evaChat(model, withImages(sendMessages, images.urls));
    if (!r.text.trim()) throw Error("empty_result");
    const result = await settle(r.text, r.usage, r.finishReason);
    return NextResponse.json(result, { status: "error" in result ? 409 : 200 });
  } catch (e) {
    return NextResponse.json(await failed(e), { status: 502 });
  }
}
export const POST = privateApi(handlePOST);
