import type { Bindings } from "./paid";
import type { AudioModel } from "./eva-audio-catalog";
import type { submitAudio } from "./eva-audio-adapter";
import { settleAudio } from "./audio-catalog.ts";
import { refundCall } from "./eva-settlement.ts";

type ResponseData = Awaited<ReturnType<typeof submitAudio>>;
type Env = Pick<Bindings, "DB" | "VIDEOS">;
export function audioPending(id: string) {
  return Response.json({ id, status: "processing", pollAfterSeconds: 5 }, { status: 202 });
}

export function audioReplay(row: Record<string, unknown>) {
  if (row.state === "succeeded" && row.result_json) return Response.json(JSON.parse(String(row.result_json)));
  if (row.state === "failed_refunded") return Response.json({ id: row.id, status: "failed",
    error: row.credits === 0 ? "处理失败，未扣积分" : "生成失败，已退积分" });
  return audioPending(String(row.id));
}

export async function failAudio(db: Bindings["DB"], id: string, reason: string) {
  await refundCall(db, id, reason);
  return readSettled(db, id);
}
async function readSettled(db: Bindings["DB"], id: string) {
  const row = await db.prepare("SELECT id,state,result_json,credits FROM eva_calls WHERE id=? AND business='audio'")
    .bind(id).first<Record<string, unknown>>();
  return row ? audioReplay(row) : audioPending(id);
}

// The same guarded statement delivers sync and async results. Concurrent polls
// always return the winning stored response, even if recovery refunded first.
export async function completeAudio(env: Env, model: AudioModel, id: string, hold: number,
  result: Extract<ResponseData, { state: "succeeded" }>) {
  const { DB: db } = env;
  const billed = settleAudio(model, hold, result.durationSec, result.tokens);
  if (billed === null) return failAudio(db, id, "audio_unmetered");
  const tracks = [...result.tracks];
  if (result.bytes) {
    await env.VIDEOS.put("audio/" + id, result.bytes);
    tracks.push({ url: "/api/gen/audio/media/" + id });
  }
  if (!tracks.length && !result.transcript && !result.assetId) return failAudio(db, id, "audio_undelivered");
  const payload = { id, status: "succeeded", model: model.name, tracks, audioUrl: tracks[0]?.url,
    transcript: result.transcript, assetId: result.assetId, mime: result.mime, tokens: result.tokens,
    durationSec: result.durationSec ?? null, credits: billed, heldCredits: hold };
  const settled = await db.prepare(`UPDATE eva_calls SET state='succeeded',billed_credits=?,total_tokens=?,result_json=?,updated_at=?
    WHERE id=? AND state='held' AND business='audio' RETURNING id`)
    .bind(billed, result.tokens ?? null, JSON.stringify(payload), new Date().toISOString(), id).first();
  return settled ? Response.json(payload) : readSettled(db, id);
}
