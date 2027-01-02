import {touchActivity} from '@/lib/activity';
import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { saveModerationLog } from "@/lib/db";
import { bindings, storage } from "@/lib/paid-env";
import { storageQuotaOk } from "@/lib/storage";
import { creditsToCostFen } from "@/lib/eva-budget";
import { validIdempotencyKey, requestFingerprint } from "@/lib/eva-idempotency.ts";
import { yuanToMicro } from "@/lib/money.ts";
import { MJ_PROMPT_LIMIT, MJ_PROMPT_TOO_LONG, readableUpstreamError } from "@/lib/upstream-error.ts";
import { evaImageModel, EVA_IMAGE_UNAVAILABLE, evaImageAspectSupported, evaImageQuoteCredits, evaImageRealEnabled, evaImageSpecVerified, evaImageSupportedAspects } from "@/lib/eva-llm";
export const dynamic = "force-dynamic";
const ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4"];
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
    if(!user && /(?:^|;\s*)i2v-session=/.test(req.headers.get('cookie')??''))return Response.json({error:'请重新登录'},{status:401});
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  let model = String(body.model ?? "");
  const prompt = String(body.prompt ?? "").trim();
  const aspect = String(body.aspect_ratio ?? "1:1");
  if (!ASPECTS.includes(aspect))
    return NextResponse.json({ error: "不支持此画幅，未扣积分", code: "MODEL_ASPECT_UNSUPPORTED" }, { status: 400 });
  if (!evaImageModel(model)) return NextResponse.json({ error: "模型不存在" }, { status: 400 });
  model = evaImageModel(model)!.id;
  if (!evaImageSpecVerified(model, aspect))
    return NextResponse.json({ error: "该模型/规格协议待核实，暂未开放真实生成，未扣积分", code: "MODEL_UNVERIFIED" }, { status: 503 });
  if (EVA_IMAGE_UNAVAILABLE.has(model))
    return NextResponse.json({ error: "该模型暂不可用，未扣积分", code: "MODEL_IMAGE_NO_CHANNEL" }, { status: 503 });
  if (!evaImageAspectSupported(model, aspect))
    return NextResponse.json({ error: `该模型不支持 ${aspect} 画幅，请换用 ${(evaImageSupportedAspects(model) ?? []).join(" / ")}，未扣积分`, code: "MODEL_ASPECT_UNSUPPORTED" }, { status: 400 });
  if (!prompt || prompt.length > 5000) return NextResponse.json({ error: "提示词为空或过长" }, { status: 400 });
  const mjLimit = evaImageModel(model)?.upstream === "midjourney-v7" ? 1010 : MJ_PROMPT_LIMIT;
  if (evaImageModel(model)?.family === "midjourney" && prompt.length > mjLimit)
    return NextResponse.json({ error: mjLimit === 1010 ? "Midjourney V7提示词最多1010字，请删减后重试" : MJ_PROMPT_TOO_LONG, code: "MJ_PROMPT_TOO_LONG" }, { status: 400 });
  if (evaImageQuoteCredits(model) === null)
    return NextResponse.json({ error: "该模型价格待核实，未开放收费", code: "MODEL_IMAGE_PRICE_UNKNOWN" }, { status: 503 });
  if (!evaImageRealEnabled()) return NextResponse.json({ error: "生图待开启，未扣积分", code: "MODEL_IMAGE_DISABLED", credits: evaImageQuoteCredits(model) }, { status: 503 });
  if(user)await touchActivity(user.id);
  const gate = requireVerified(user);
  if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
  if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
  // Multi-tab account switch guard: reject before any freeze/charge.
  if ("expectedUserId" in body && body.expectedUserId !== user?.id)
    return NextResponse.json({ error: "登录账号已更换，请重新确认，未扣积分", code: "ACCOUNT_CHANGED" }, { status: 409 });
  const mod = moderatePrompt(prompt);
  if (mod.blocked) { await saveModerationLog(mod.category!, "gen-image", prompt); return NextResponse.json({ error: mod.message, code: "moderation_blocked", category: mod.category, categoryLabel: mod.categoryLabel }, { status: 400 }); }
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
      return NextResponse.json({ error: readableUpstreamError(String(existing.error ?? "")), code: "MODEL_FAILED" }, { status: 502 });
    if (existing.state === "refund_pending")
      return NextResponse.json({ error: "退款待核对，请勿重复提交", code: "REFUND_PENDING" }, { status: 503 });
    const t = await db.prepare("SELECT id FROM image_tasks WHERE eva_call_id=?").bind(String(existing.id)).first<{ id: string }>().catch(() => null);
    if (!t) return NextResponse.json({ error: "任务待核对，请勿重复提交" }, { status: 503 });
    return NextResponse.json({ id: t.id, status: "processing", images: [], pollAfterSeconds: 5 }, { status: 202 });
  }
  // Storage soft limit (default 8GB): refuse before freezing credits.
  if (!(await storageQuotaOk(storage())))
    return NextResponse.json({ error: "存储空间已接近上限，暂时无法生成新图片，未扣积分", code: "STORAGE_FULL" }, { status: 503 });
  const ref = "eva-img-" + crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const now = new Date().toISOString();
  // D1 batch rolls back both the budget/hold trigger and the task on error.
  try {
    const estMicro = yuanToMicro(evaImageModel(model)?.yuanPerImage ?? 0);
    await db.batch([
      db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,aspect,credits,reserved_cost_fen,
        request_fingerprint,estimated_cost_micro,created_at,updated_at,state,held_credits)
        VALUES(?,?,'image',?,?,?,?,?,?,?,?,?,'held',?)`)
        .bind(ref, user.id, model, idem, aspect, credits, creditsToCostFen(credits), fingerprint, estMicro, now, now, credits),
      db.prepare(`INSERT INTO image_tasks
        (id,prompt,aspect,speed,action,mode,status,images_json,error,user_id,eva_call_id,created_at,updated_at)
        VALUES (?,?,?,?,'generate','eva','processing','[]',NULL,?,?,?,?)`)
        .bind(taskId, prompt, aspect, modelName, user.id, ref, now, now),
    ]);
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE") || msg.includes("unique")) return NextResponse.json({ error: "重复提交，已拦截未重复扣费", code: "duplicate" }, { status: 409 });
    if (msg.includes("unverified")) return NextResponse.json({ error: "该模型/规格未开放或次数已用完，未扣积分", code: "MODEL_UNVERIFIED" }, { status: 503 });
    if (msg.includes("budget")) return NextResponse.json({ error: "预算已用完，未扣积分", code: "MODEL_BUDGET" }, { status: 429 });
    if (msg.includes("balance")) return NextResponse.json({ error: "可用积分不足", credits }, { status: 402 });
    console.error(JSON.stringify({ event: "eva_image_insert_failed", error: msg.slice(0, 200) }));
    return NextResponse.json({ error: "提交结果待确认，请使用原请求重试", code: "MODEL_DB_UNAVAILABLE" }, { status: 503 });
  }
  // A lost send acknowledgement can mean the consumer already started.
  // The task is the durable outbox. Cron recovers it under the same claim.
  try {
    await bindings()!.WAN_QUEUE.send("eva-image:" + taskId);
  } catch {
    console.error(JSON.stringify({ event: "eva_image_dispatch_pending", taskId }));
  }
  return NextResponse.json({ id: taskId, status: "processing", images: [], credits,
    prompt, aspect, mode: "real", model: modelName, createdAt: now, pollAfterSeconds: 5 }, { status: 202 });
}
export const POST = privateApi(handlePOST);
