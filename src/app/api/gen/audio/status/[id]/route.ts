import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { bindings } from "@/lib/paid-env";
import { refundCall } from "@/lib/eva-settlement.ts";
import { evaAudioPoll, evaAudioBilledCredits } from "@/lib/eva-audio";
export const dynamic = "force-dynamic";
async function handleGET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getCurrentUser(req).catch(() => null);
  const db = bindings()?.DB;
  if (!db || !user) return NextResponse.json({ error: "服务未就绪" }, { status: 503 });
  const row = await db.prepare("SELECT * FROM eva_calls WHERE id=? AND user_id=? AND business='audio'")
    .bind(id, user.id).first<Record<string, unknown>>().catch(() => null);
  if (!row) return NextResponse.json({ error: "任务不存在" }, { status: 404 });
  if (row.state === "succeeded" && row.result_json) return NextResponse.json(JSON.parse(String(row.result_json)));
  if (row.state === "failed_refunded") return NextResponse.json({ id, status: "failed", error: "生成失败，已退积分" });
  if (!row.upstream_task_id) return NextResponse.json({ id, status: "processing", pollAfterSeconds: 5 }, { status: 202 });
  let result;
  try { result = await evaAudioPoll(String(row.upstream_task_id)); }
  catch { return NextResponse.json({ id, status: "processing", pollAfterSeconds: 5 }, { status: 202 }); }
  if (result.state === "processing") return NextResponse.json({ id, status: "processing", pollAfterSeconds: 5 }, { status: 202 });
  if (result.state === "failed") {
    await refundCall(db, id, "audio_undelivered");
    return NextResponse.json({ id, status: "failed", error: "生成失败，已退积分" });
  }
  if (!result.audioUrl) return NextResponse.json({ id, status: "processing", pollAfterSeconds: 5 }, { status: 202 });
  const hold = Number(row.held_credits ?? row.credits);
  const billed = evaAudioBilledCredits(result.durationSec ?? Number(row.duration ?? 30), hold);
  const payload = { id, status: "succeeded", audioUrl: result.audioUrl, durationSec: result.durationSec ?? null, credits: billed, heldCredits: hold };
  await db.prepare(`UPDATE eva_calls SET state='succeeded',billed_credits=?,result_json=?,updated_at=?
    WHERE id=? AND state='held'`).bind(billed, JSON.stringify(payload), new Date().toISOString(), id).run();
  return NextResponse.json(payload);
}
export const GET = privateApi(handleGET);
