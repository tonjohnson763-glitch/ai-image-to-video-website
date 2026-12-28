import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { bindings } from "@/lib/paid-env";
import { creditsToCostFen, refundOnce } from "@/lib/eva-budget";
import { validIdempotencyKey, requestFingerprint } from "@/lib/eva-idempotency.ts";
import { yuanToMicro } from "@/lib/money.ts";
import { evaImageModel, EVA_IMAGE_UNAVAILABLE, evaImageQuoteCredits, evaImageRealEnabled, evaImageSpecVerified } from "@/lib/eva-llm";
export const dynamic = "force-dynamic";
const ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4"];
async function handlePOST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const model = String(body.model ?? "");
  const prompt = String(body.prompt ?? "").trim();
  const aspect = ASPECTS.includes(String(body.aspect_ratio)) ? String(body.aspect_ratio) : "1:1";
  if (!evaImageModel(model)) return NextResponse.json({ error: "模型不存在" }, { status: 400 });
  if (!evaImageSpecVerified(model, aspect))
    return NextResponse.json({ error: "该模型/规格协议待核实，暂未开放真实生成，未扣积分", code: "EVA_MODEL_UNVERIFIED" }, { status: 503 });
  if (EVA_IMAGE_UNAVAILABLE.has(model))
    return NextResponse.json({ error: "该模型上游暂不可用，未扣积分", code: "EVA_IMAGE_NO_CHANNEL" }, { status: 503 });
  if (!prompt || prompt.length > 1000) return NextResponse.json({ error: "提示词为空或过长" }, { status: 400 });
  if (evaImageQuoteCredits(model) === null)
    return NextResponse.json({ error: "该模型价格待核实，未开放收费", code: "EVA_IMAGE_PRICE_UNKNOWN" }, { status: 503 });
  if (!evaImageRealEnabled()) return NextResponse.json({ error: "EVA生图待开启，未扣积分", code: "EVA_IMAGE_DISABLED", credits: evaImageQuoteCredits(model) }, { status: 503 });
  const user = await getCurrentUser(req).catch(() => null);
  const gate = requireVerified(user);
  if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
  if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
  const mod = moderatePrompt(prompt);
  if (mod.blocked) return NextResponse.json({ error: mod.message, code: "moderation_blocked" }, { status: 400 });
  const credits = evaImageQuoteCredits(model)!;
  const modelName = evaImageModel(model)?.name ?? model;
  const db = bindings()?.DB;
  if (!db || !user) return NextResponse.json({ error: "服务未就绪" }, { status: 503 });
  const idem = validIdempotencyKey(req.headers.get("Idempotency-Key"));
  if (!idem) return NextResponse.json({ error: "缺少有效请求编号", code: "IDEMPOTENCY_KEY_REQUIRED" }, { status: 400 });
  const fingerprint = await requestFingerprint({ business: "image", model, prompt, aspect });
  const existing = await db.prepare("SELECT * FROM eva_calls WHERE user_id=? AND business='image' AND idempotency_key=?")
    .bind(user.id, idem).first<Record<string, unknown>>().catch(() => null);
  if (existing) {
    if (existing.request_fingerprint !== fingerprint)
      return NextResponse.json({ error: "请求编号已用于不同内容", code: "idempotency_conflict" }, { status: 409 });
    if (existing.state === "succeeded" && existing.result_json)
      return NextResponse.json(JSON.parse(String(existing.result_json)));
    if (existing.state === "failed_refunded")
      return NextResponse.json({ error: "上游调用失败，已退积分", code: "EVA_UPSTREAM_FAILED" }, { status: 502 });
    const t = await db.prepare("SELECT id FROM image_tasks WHERE eva_call_id=?").bind(String(existing.id)).first<{ id: string }>().catch(() => null);
    return NextResponse.json({ id: t?.id ?? null, status: "processing", images: [], pollAfterSeconds: 5 }, { status: 202 });
  }
  const ref = "eva-img-" + crypto.randomUUID();
  // One transaction (eva_calls trigger): test-limit + business budget
  // + global budget + credit charge. Any abort = no charge at all.
  try {
    const estMicro = yuanToMicro(evaImageModel(model)?.yuanPerImage ?? 0);
    await db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,aspect,credits,reserved_cost_fen,request_fingerprint,estimated_cost_micro,created_at,updated_at)
      VALUES(?,?,'image',?,?,?,?,?,?,?,?,?)`)
      .bind(ref, user.id, model, idem, aspect, credits, creditsToCostFen(credits), fingerprint, estMicro, new Date().toISOString(), new Date().toISOString()).run();
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE") || msg.includes("unique")) return NextResponse.json({ error: "重复提交，已拦截未重复扣费", code: "duplicate" }, { status: 409 });
    if (msg.includes("unverified")) return NextResponse.json({ error: "该模型/规格未开放或次数已用完，未扣积分", code: "EVA_MODEL_UNVERIFIED" }, { status: 503 });
    if (msg.includes("budget")) return NextResponse.json({ error: "EVA 预算已用完，未扣积分", code: "EVA_BUDGET" }, { status: 429 });
    if (msg.includes("balance")) return NextResponse.json({ error: "可用积分不足", credits }, { status: 402 });
    console.error(JSON.stringify({ event: "eva_image_insert_failed", error: msg.slice(0, 200) }));
    return NextResponse.json({ error: "服务暂时不可用，未扣积分", code: "EVA_DB_UNAVAILABLE" }, { status: 503 });
  }
  const taskId = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await db.prepare(`INSERT INTO image_tasks
      (id,prompt,aspect,speed,action,mode,status,images_json,error,user_id,eva_call_id,created_at,updated_at)
      VALUES (?,?,?,?,'generate','eva','processing','[]',NULL,?,?,?,?)`)
      .bind(taskId, prompt, aspect, modelName, user.id, ref, now, now).run();
  } catch {
    const refunded = await refundOnce(db, user.id, ref, credits, model);
    await db.prepare("UPDATE eva_calls SET state=?,error='record_write_failed',updated_at=? WHERE id=?")
      .bind(refunded ? "failed_refunded" : "refund_pending", now, ref).run().catch(() => {});
    return NextResponse.json({ error: "记录写入失败，未调用上游，已退积分", code: "RECORD_WRITE_FAILED" }, { status: 503 });
  }
  try {
    await bindings()!.WAN_QUEUE.send("eva-image:" + taskId);
  } catch {
    const refunded = await refundOnce(db, user.id, ref, credits, model);
    await db.prepare("UPDATE eva_calls SET state=?,error='queue_failed',updated_at=? WHERE id=?")
      .bind(refunded ? "failed_refunded" : "refund_pending", now, ref).run().catch(() => {});
    await db.prepare("UPDATE image_tasks SET status='failed',error='queue_failed',updated_at=? WHERE id=?")
      .bind(now, taskId).run().catch(() => {});
    return NextResponse.json({ error: "排队失败，已退积分", code: "QUEUE_FAILED" }, { status: 503 });
  }
  return NextResponse.json({ id: taskId, status: "processing", images: [], credits,
    prompt, aspect, mode: "eva", model: modelName, createdAt: now, pollAfterSeconds: 5 }, { status: 202 });
}
export const POST = privateApi(handlePOST);
