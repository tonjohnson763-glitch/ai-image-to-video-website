import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { bindings } from "@/lib/paid-env";
import { creditsToCostFen, refundOnce } from "@/lib/eva-budget";
import { evaImageGenerate, evaImageModel, EVA_IMAGE_UNAVAILABLE, evaImageQuoteCredits, evaImageRealEnabled, evaImageSpecVerified } from "@/lib/eva-llm";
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
  const idem = (req.headers.get("Idempotency-Key") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || crypto.randomUUID();
  const ref = "eva-img-" + crypto.randomUUID();
  // One transaction (eva_calls trigger): test-limit + business budget
  // + global budget + credit charge. Any abort = no charge at all.
  try {
    await db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,aspect,credits,reserved_cost_fen,created_at,updated_at)
      VALUES(?,?,'image',?,?,?,?,?,?,?)`)
      .bind(ref, user.id, model, idem, aspect, credits, creditsToCostFen(credits), new Date().toISOString(), new Date().toISOString()).run();
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE") || msg.includes("unique")) return NextResponse.json({ error: "重复提交，已拦截未重复扣费", code: "duplicate" }, { status: 409 });
    if (msg.includes("unverified")) return NextResponse.json({ error: "该模型/规格未开放或次数已用完，未扣积分", code: "EVA_MODEL_UNVERIFIED" }, { status: 503 });
    if (msg.includes("budget")) return NextResponse.json({ error: "EVA 预算已用完，未扣积分", code: "EVA_BUDGET" }, { status: 429 });
    return NextResponse.json({ error: "可用积分不足", credits }, { status: 402 });
  }
  const taskId = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    const images = await evaImageGenerate(model, prompt, aspect);
    await db.prepare(`INSERT OR REPLACE INTO image_tasks
      (id,prompt,aspect,speed,action,mode,status,images_json,error,user_id,created_at,updated_at)
      VALUES (?,?,?,?,'generate','eva','succeeded',?,NULL,?,?,?)`)
      .bind(taskId, prompt, aspect, modelName, JSON.stringify(images), user.id, now, now).run().catch(() => {});
    await db.prepare("UPDATE eva_calls SET state='succeeded',actual_cost_fen=?,updated_at=? WHERE id=?")
      .bind(creditsToCostFen(credits), now, ref).run().catch(() => {});
    return NextResponse.json({ id: taskId, status: "succeeded", images, credits, prompt, aspect, mode: "eva", model: modelName, createdAt: now });
  } catch (e) {
    const refunded = await refundOnce(db, user.id, ref, credits, model);
    await db.prepare("UPDATE eva_calls SET state=?,updated_at=? WHERE id=?")
      .bind(refunded ? "failed_refunded" : "refund_pending", now, ref).run().catch(() => {});
    const reason = e instanceof Error ? e.message.replace(/[^A-Za-z0-9 _.-]/g, "").slice(0, 80) : "";
    await db.prepare(`INSERT OR REPLACE INTO image_tasks
      (id,prompt,aspect,speed,action,mode,status,images_json,error,user_id,created_at,updated_at)
      VALUES (?,?,?,?,'generate','eva','failed','[]',?,?,?,?)`)
      .bind(taskId, prompt, aspect, modelName, reason || "upstream failed", user.id, now, now).run().catch(() => {});
    return NextResponse.json({ error: refunded ? `上游调用失败，已退积分${reason ? "（" + reason + "）" : ""}` : "上游调用失败，退款待核对，请联系站长", code: refunded ? "EVA_UPSTREAM_FAILED" : "REFUND_PENDING" }, { status: 502 });
  }
}
export const POST = privateApi(handlePOST);
