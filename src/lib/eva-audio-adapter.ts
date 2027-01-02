import type { AudioModel } from "./eva-audio-catalog.ts";
import { evaAudioKey } from "./eva-audio.ts";
import { httpsAudio, mediaId, type AudioDelivery } from "./audio-media.ts";

type Fields = Record<string, unknown>;
type Result =
  | { state: "failed" }
  | { state: "processing"; taskId?: string }
  | ({ state: "succeeded"; bytes?: Uint8Array; mime?: string } & AudioDelivery);

const paths = {
  seed: "/v1/audio/generations", speech: "/v1/audio/speech",
  tts: "/senjix/v1/tts", mimo: "/v1/audio/mimo", asr: "/senjix/v1/asr",
  aim: "/aimxapi/v1/audio/music/generations", suno: "/senjix/suno/v1/tasks",
  suno_new: "/music/generations",
};
const polls = {
  ...paths, seed: "/v1/audio/tasks", asr: "/senjix/v1/jobs", tts: "/senjix/v1/jobs",
  aim: "/aimxapi/v1/audio/music/tasks",
};
const positive = (v: unknown) => {
  const n = typeof v === "number" || typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const string = (v: unknown) => typeof v === "string" ? v.trim() : "";
export function audioRequest(m: AudioModel, body: Fields, seconds: number) {
  const prompt = string(body.prompt);
  const input = m.input;
  const out: Fields = { model: m.upstream };
  if (["prompt","speech","reference","edit"].includes(input)) {
    if (!prompt || prompt.length > 10000) throw Error("请填写不超过 10000 字的文本");
    if (input === "speech") {
      out.input = prompt;
      const voice = string(body.voice);
      if (voice.length > 128) throw Error("音色 ID 过长");
      if (voice) out.voice = voice;
      if (m.protocol === "speech") out.response_format = "mp3";
    } else if (input === "reference") out.text = prompt;
    else out.prompt = prompt;
  }
  if (m.unit === "秒" && m.protocol !== "asr") out.duration = seconds;
  if (!["prompt","speech"].includes(input)) {
    const url = httpsAudio(body.source);
    const clip = mediaId(body.source);
    if (input === "concat") {
      const other = mediaId(body.secondSource);
      if (!clip || !other || clip === other) throw Error("请填写两个不同的音轨 ID");
      out.clip_ids = [clip, other];
    } else if (input === "reference") {
      if (!url) throw Error("请提供参考音频 HTTPS 地址");
      out.reference_audio_url = url;
    } else if (url) out.audio_url = url;
    else if (clip && m.protocol !== "asr") out.clip_id = clip;
    else throw Error("请填写有效的音频地址或音轨 ID");
  }
  function number(key: string, min: number, max: number) {
    const v = body[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
      throw Error("请检查音频处理参数");
    return v;
  }
  if (input === "speed") out.speed = number("speed", 0.5, 2);
  if (input === "crop") {
    const start = number("start", 0, 3600), end = number("end", 0, 3600);
    if (end <= start) throw Error("结束时间必须大于开始时间");
    out.start_time = start;
    out.end_time = end;
  }
  if (input === "fade") {
    const fadeIn = number("fadeIn", 0, 60), fadeOut = number("fadeOut", 0, 60);
    if (!fadeIn && !fadeOut) throw Error("请指定淡入或淡出秒数");
    out.fade_in = fadeIn;
    out.fade_out = fadeOut;
  }
  return out;
}

// Accept direct results and nested task envelopes. Only allowlisted media
// fields survive parsing. Never expose provider messages or request headers.
export function parseAudio(m: AudioModel, data: unknown): Result {
  const result: AudioDelivery = { tracks: [] };
  let taskId: string | undefined, fallbackId: string | undefined, pending = false, failed = false, done = false;
  function visit(value: unknown, depth = 0, field = "") {
    if (depth > 6 || result.tracks.length >= 32 || value == null) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 32)) visit(item, depth + 1, field);
      return;
    }
    if (typeof value === "string") {
      const url = httpsAudio(value);
      if (url) visit({ url }, depth + 1);
      else if (m.protocol === "asr" && ["result","output","data"].includes(field) && value.trim())
        result.transcript ??= value.trim();
      return;
    }
    if (typeof value !== "object") return;
    const d = value as Fields;
    const state = string(d.status ?? d.state ?? d.task_status).toLowerCase();
    if (["failed","failure","error","cancelled","canceled","expired","rejected"].includes(state) || d.success === false) failed = true;
    if (["queued","pending","running","submitted","in_progress","processing","streaming"].includes(state)) pending = true;
    if (["success","succeeded","completed","complete","done","finished"].includes(state)) done = true;
    taskId ??= mediaId(d.task_id ?? d.taskId ?? d.job_id ?? d.jobId ?? d.request_id);
    fallbackId ??= mediaId(d.id);
    const usage = (d.usage ?? {}) as Fields;
    const n = positive(usage.total_tokens ?? d.total_tokens ?? usage.tokens);
    if (n && Number.isSafeInteger(n)) result.tokens ??= n;
    const ms = positive(usage.duration_ms ?? d.duration_ms ?? d.audio_duration_ms);
    result.durationSec ??= positive(usage.billing_seconds ?? usage.output_audio_duration ??
      usage.seconds ?? usage.duration ?? d.duration_seconds ?? d.duration ?? d.audio_duration ?? d.seconds)
      ?? (ms ? ms / 1000 : undefined);
    if (m.protocol === "asr") {
      const transcript = string(d.transcript ?? d.text ?? d.transcription);
      if (transcript) result.transcript ??= transcript;
      else if (Array.isArray(d.segments)) {
        const text = d.segments.map(segment => string(segment?.text)).join(" ").trim();
        if (text) result.transcript ??= text;
      }
    } else {
      const url = httpsAudio(d.audio_url ?? d.audioUrl ?? d.output_url ?? d.music_url ?? d.download_url ?? d.source_audio_url ?? d.url);
      if (url && !result.tracks.some(t => t.url === url)) {
        result.tracks.push({ url, title: string(d.title ?? d.name).slice(0, 120) || undefined,
          clipId: mediaId(d.clip_id ?? d.clipId ?? d.id) });
      }
      if (m.input === "source") result.assetId ??= mediaId(d.voice_id ?? d.asset_id ?? d.persona_id);
    }
    if (field === "stems" || field === "assets") {
      for (const [name, item] of Object.entries(d).slice(0, 32)) {
        const url = httpsAudio(item);
        if (url) visit({ url, title: name }, depth + 1);
      }
    }
    for (const key of ["data","result","output","audio","audios","clips","tracks","songs","music",
      "assets","stems","response","audio_urls","sunoData","suno_data","results","task","job"])
      if (d[key] != null) visit(d[key], depth + 1, key);
  }
  visit(data);
  taskId ??= fallbackId;
  if (failed) return { state: "failed" };
  if (pending) return { state: "processing", taskId };
  if (result.tracks.length || result.transcript || result.assetId) return { state: "succeeded", ...result };
  return done ? { state: "failed" } : { state: "processing", taskId };
}

async function request(m: AudioModel, path: string, body?: Fields, idempotencyKey?: string): Promise<Result> {
  const key = evaAudioKey();
  if (!key) throw Error("audio disabled");
  const response = await fetch("https://api.eveapis.com" + path, {
    method: body ? "POST" : "GET", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(body ? 120000 : 30000),
  });
  if (!response.ok) throw Error("audio request failed");
  const mime = response.headers.get("content-type")?.split(";")[0].toLowerCase();
  if (mime?.startsWith("audio/") || mime === "application/octet-stream") {
    if (m.protocol === "asr" || Number(response.headers.get("content-length")) > 20 * 1024 * 1024)
      throw Error("invalid media");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw Error("invalid media");
    return { state: "succeeded", tracks: [], bytes, mime: mime === "application/octet-stream" ? "audio/mpeg" : mime,
      durationSec: positive(response.headers.get("x-audio-duration") ?? response.headers.get("x-duration-seconds")) };
  }
  return parseAudio(m, await response.json());
}
export function submitAudio(m: AudioModel, body: Fields, id: string) {
  return request(m, paths[m.protocol], body, id);
}
export function pollAudio(m: AudioModel, id: string) {
  if (!mediaId(id)) throw Error("invalid task");
  return request(m, polls[m.protocol] + "/" + encodeURIComponent(id));
}
