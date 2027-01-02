import { touchActivity } from "@/lib/activity";
import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, requireVerified } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { moderatePrompt } from "@/lib/moderation";
import { saveModerationLog } from "@/lib/db";
import { bindings } from "@/lib/paid-env";
import { creditsToCostFen } from "@/lib/eva-budget";
import { validIdempotencyKey, requestFingerprint } from "@/lib/eva-idempotency.ts";
import { audioModel } from "@/lib/eva-audio-catalog";
import { audioRequest, submitAudio } from "@/lib/eva-audio-adapter";
import { audioHold } from "@/lib/audio-catalog";
import { audioReplay, completeAudio, failAudio } from "@/lib/audio-settlement";
import { EVA_AUDIO_MODEL_ID, evaAudioSeconds, evaAudioRealEnabled, evaAudioCreate } from "@/lib/eva-audio";
export const dynamic = "force-dynamic";
async function handlePOST(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body))
    return NextResponse.json({ error: "请求无效" }, { status: 400 });
  const model = audioModel(body.model ?? EVA_AUDIO_MODEL_ID);
  if (!model) return NextResponse.json({ error: "模型不存在" }, { status: 400 });
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const cap = evaAudioSeconds(body.seconds ?? body.capSeconds);
  let request;
  try { request = audioRequest(model, body, cap); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "参数无效" }, { status: 400 }); }
  if (!evaAudioRealEnabled()) return NextResponse.json({ error: "音频待开启，未扣积分", code: "MODEL_AUDIO_DISABLED" }, { status: 503 });
  await touchActivity(user.id);
  const gate = requireVerified(user);
  if (gate) return NextResponse.json({ error: gate.error, code: gate.code }, { status: gate.status });
  if (!paidAccessAllowed(user)) return NextResponse.json({ error: "内测白名单外" }, { status: 403 });
  if ("expectedUserId" in body && body.expectedUserId !== user.id)
    return NextResponse.json({ error: "登录账号已更换，请重新确认，未扣积分", code: "ACCOUNT_CHANGED" }, { status: 409 });
  const mod = moderatePrompt(prompt);
  if (mod.blocked) { await saveModerationLog(mod.category!, "eva-audio-generate", prompt); return NextResponse.json({ error: mod.message, code: "moderation_blocked" }, { status: 400 }); }
  const env = bindings();
  const db = env?.DB;
  if (!db || !env) return NextResponse.json({ error: "服务未就绪" }, { status: 503 });
  const idem = validIdempotencyKey(req.headers.get("Idempotency-Key"));
  if (!idem) return NextResponse.json({ error: "缺少有效请求编号", code: "IDEMPOTENCY_KEY_REQUIRED" }, { status: 400 });
  const fingerprint = await requestFingerprint(model.protocol === "seed"
    ? { business: "audio", model: EVA_AUDIO_MODEL_ID, prompt, cap }
    : { business: "audio", model: model.internal, request, cap: model.unit === "秒" ? cap : null });
  const existing = await db.prepare("SELECT * FROM eva_calls WHERE user_id=? AND business='audio' AND idempotency_key=?")
    .bind(user.id, idem).first<Record<string, unknown>>().catch(() => null);
  function replay(row: Record<string, unknown>) {
    if (row.request_fingerprint !== fingerprint)
      return NextResponse.json({ error: "请求编号已用于不同内容", code: "idempotency_conflict" }, { status: 409 });
    return audioReplay(row);
  }
  if (existing) return replay(existing);
  const credits = audioHold(model, prompt, cap);
  const ref = "eva-audio-" + crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,duration,credits,reserved_cost_fen,
      request_fingerprint,estimated_cost_micro,created_at,updated_at,state,held_credits)
      VALUES(?,?,'audio',?,?,?,?,?,?,?,?,?,'held',?)`)
      .bind(ref, user.id, model.internal, idem, model.unit === "秒" ? cap : null, credits, credits ? creditsToCostFen(credits) : 0, fingerprint,
        model.protocol === "seed" ? Math.round(cap * 22500) : Math.ceil(credits * 1e6 / 18), now, now, credits).run();
  } catch (e) {
    const msg = String(e);
    if (msg.includes("balance")) return NextResponse.json({ error: "可用积分不足", credits }, { status: 402 });
    if (msg.includes("budget") || msg.includes("unverified")) return NextResponse.json({ error: "音频预算/额度未开放，未扣积分" }, { status: 503 });
    const raced = await db.prepare("SELECT * FROM eva_calls WHERE user_id=? AND business='audio' AND idempotency_key=?").bind(user.id, idem).first<Record<string, unknown>>().catch(() => null);
    if (raced) return replay(raced);
    return NextResponse.json({ error: "提交结果待确认，请使用原请求重试" }, { status: 503 });
  }
  const eligible = await db.prepare("SELECT id FROM users WHERE id=? AND disabled=0 AND email_verified_at IS NOT NULL").bind(user.id).first();
  if (!eligible) {
    await failAudio(db, ref, "account_disabled");
    return NextResponse.json({ error: "账号不可用" }, { status: 403 });
  }
  try {
    const result = model.protocol === "seed"
      ? { state: "processing" as const, taskId: await evaAudioCreate(prompt, cap, ref) }
      : await submitAudio(model, request, ref);
    if (result.state === "succeeded") return await completeAudio(env, model, ref, credits, result);
    if (result.state === "failed" || !result.taskId) return failAudio(db, ref, "audio_undelivered");
    await db.prepare("UPDATE eva_calls SET upstream_task_id=?,updated_at=? WHERE id=? AND state='held'")
      .bind(result.taskId, new Date().toISOString(), ref).run();
  } catch {
    console.error("audio_submit_failed", ref);
    return failAudio(db, ref, "audio_submit_failed");
  }
  return NextResponse.json({ id: ref, status: "processing", credits, pollAfterSeconds: 5 }, { status: 202 });
}
export const POST = privateApi(handlePOST);
