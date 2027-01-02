// EVA Seed Audio 1.5 (配音+音效). Upstream: POST /v1/audio/generations,
// GET /v1/audio/tasks/{id}. Cost ¥0.015/s (no reference video), sale =
// cost x1.8, 1 yuan = 10 credits => 0.27 cr/s, billed ceil to 0.1 cr.
// Hold is by user-selected duration cap; settle by actual seconds.
export const EVA_AUDIO_MODEL_ID = "eva-audio-seed-1.5";
export const EVA_AUDIO_UPSTREAM = "seed-audio-1.5";
export const EVA_AUDIO_COST_YUAN_PER_SEC = 0.015;
export const EVA_AUDIO_CREDITS_PER_SEC = 0.3;
export const EVA_AUDIO_MIN_SEC = 1;
export const EVA_AUDIO_MAX_SEC = 60;
export function evaAudioSeconds(v: unknown): number { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(EVA_AUDIO_MAX_SEC, Math.max(EVA_AUDIO_MIN_SEC, n)) : 4; }
export function evaAudioHoldCredits(capSec: number): number {
  return Math.ceil(EVA_AUDIO_CREDITS_PER_SEC * capSec * 1.5 * 10 - 1e-9) / 10; // 50% buffer: upstream may overrun target seconds
}
export function evaAudioBilledCredits(actualSec: number, holdCredits: number): number {
  const billed = Math.ceil(Math.max(1, actualSec) * EVA_AUDIO_CREDITS_PER_SEC * 10 - 1e-9) / 10;
  return Math.min(holdCredits, Math.max(0.1, billed));
}
export function evaAudioKey(): string {
  return (process.env.EVA_AUDIO_API_KEY || "").trim(); // 必须专用音频密钥，图片密钥分组不含 Seed Audio，兜底只会失败
}
export function evaAudioRealEnabled(): boolean {
  if (process.env.EVA_AUDIO_ENABLED === "false") return false;
  return Boolean(evaAudioKey());
}
const BASE = "https://api.eveapis.com/v1";
async function call(path: string, init?: RequestInit) {
  const res = await fetch(BASE + path, {
    ...init, redirect: "error", signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${evaAudioKey()}`, "Content-Type": "application/json", ...((init?.headers as Record<string,string>) ?? {}) },
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text); } catch { /* keep empty */ }
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  return json;
}
export async function evaAudioCreate(prompt: string, seconds = 4, idempotencyKey?: string): Promise<string> {
  const j = await call("/audio/generations", {
    method: "POST", headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    body: JSON.stringify({ model: EVA_AUDIO_UPSTREAM, scenario: "omni-dubbing", prompt: `${prompt}\n目标时长约${seconds}秒。` }),
  });
  const data = j.data as Record<string,unknown> | Record<string,unknown>[] | undefined;
  const first = Array.isArray(data) ? data[0] : data;
  const id = String(j.id ?? j.task_id ?? first?.task_id ?? first?.id ?? "");
  if (!id) throw new Error("upstream no task id");
  return id;
}
export interface EvaAudioResult { state: "processing"|"succeeded"|"failed"; audioUrl?: string; durationSec?: number; error?: string }
export function parseEvaAudioTask(j: Record<string, unknown>): EvaAudioResult {
  const d = (j.data && typeof j.data === "object" ? j.data : j) as Record<string, unknown>;
  const status = String(d.status ?? d.state ?? "").toLowerCase();
  const audios = (d.result as Record<string,unknown> | undefined)?.audios;
  const firstAudio = (Array.isArray(audios) ? audios[0] : undefined) as Record<string,unknown> | undefined;
  const usage = d.usage as Record<string,unknown> | undefined;
  const url = String(firstAudio?.url ?? d.audio_url ?? d.url ?? d.output_url ?? (Array.isArray(d.output) ? d.output[0] : "") ?? "");
  const dur = Number(firstAudio?.duration ?? usage?.billing_seconds ?? usage?.output_audio_duration ?? d.duration ?? d.duration_seconds ?? d.audio_duration ?? 0);
  if (["succeeded","success","completed","done"].includes(status) || (url && status !== "failed"))
    return { state: "succeeded", audioUrl: url || undefined, durationSec: dur > 0 ? dur : undefined };
  if (["failed","error","cancelled","canceled"].includes(status))
    return { state: "failed", error: String((d.error as Record<string,unknown> | undefined)?.message ?? d.error ?? d.message ?? "生成失败") };
  return { state: "processing" };
}
export async function evaAudioPoll(taskId: string): Promise<EvaAudioResult> {
  return parseEvaAudioTask(await call(`/audio/tasks/${encodeURIComponent(taskId)}`));
}
