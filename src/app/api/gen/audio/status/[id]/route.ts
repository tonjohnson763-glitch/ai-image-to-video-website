import { privateApi } from "@/lib/private-api";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { bindings } from "@/lib/paid-env";
import { audioModel } from "@/lib/eva-audio-catalog";
import { pollAudio } from "@/lib/eva-audio-adapter";
import { audioPending, audioReplay, completeAudio, failAudio } from "@/lib/audio-settlement";
import { httpsAudio } from "@/lib/audio-media";
import { evaAudioPoll } from "@/lib/eva-audio";
export const dynamic = "force-dynamic";
async function handleGET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getCurrentUser(req).catch(() => null);
  const env = bindings();
  const db = env?.DB;
  if (!db || !env || !user) return NextResponse.json({ error: "服务未就绪" }, { status: 503 });
  const row = await db.prepare("SELECT * FROM eva_calls WHERE id=? AND user_id=? AND business='audio'")
    .bind(id, user.id).first<Record<string, unknown>>().catch(() => null);
  if (!row) return NextResponse.json({ error: "任务不存在" }, { status: 404 });
  if (row.state !== "held" || !row.upstream_task_id) return audioReplay(row);
  const model = audioModel(row.model_id);
  if (!model) return audioPending(id);
  const hold = Number(row.held_credits ?? row.credits);
  const taskId = String(row.upstream_task_id);
  try {
    if (model.protocol === "seed") {
      const result = await evaAudioPoll(taskId);
      if (result.state === "failed") return failAudio(db, id, "audio_undelivered");
      const url = httpsAudio(result.audioUrl);
      if (result.state !== "succeeded" || !url) return audioPending(id);
      return completeAudio(env, model, id, hold, { state: "succeeded", tracks: [{ url }],
        durationSec: result.durationSec ?? Number(row.duration) });
    }
    const result = await pollAudio(model, taskId);
    if (result.state === "processing") return audioPending(id);
    if (result.state === "failed") return failAudio(db, id, "audio_undelivered");
    return completeAudio(env, model, id, hold, result);
  } catch { return audioPending(id); }
}
export const GET = privateApi(handleGET);
