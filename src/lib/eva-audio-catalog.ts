import type { AudioOption, AudioUnit, AudioInput } from "./audio-catalog.ts";
import { EVA_AUDIO_MODEL_ID, EVA_AUDIO_UPSTREAM, EVA_AUDIO_CREDITS_PER_SEC } from "./eva-audio.ts";

type Protocol = "seed" | "speech" | "tts" | "mimo" | "aim" | "asr" | "suno" | "suno_new";
export interface AudioModel extends AudioOption {
  upstream: string;
  protocol: Protocol;
  internal: string;
}
function entry(upstream: string, name: string, group: string, protocol: Protocol,
  rate: number, unit: AudioUnit, input: AudioInput = "prompt", extra?: Partial<Pick<AudioModel, "minimum" | "tokenHold">>): AudioModel {
  return { id: "audio-" + upstream, internal: protocol === "seed" ? EVA_AUDIO_MODEL_ID : "eva-audio-" + upstream,
    upstream, name, group, protocol, rate, unit, input, ...extra };
}
export const audioCatalog: AudioModel[] = [
  entry(EVA_AUDIO_UPSTREAM, "Seed Audio 1.5", "配音与音效", "seed", EVA_AUDIO_CREDITS_PER_SEC, "秒"),
  entry("byteplus-tts-2", "BytePlus TTS 2", "语音合成", "speech", 2.2, "千字", "speech"),
  entry("doubao-seed-tts-3.0", "豆包 Seed TTS 3.0", "语音合成", "speech", 3.6, "千字", "speech"),
  entry("indextts2-v1", "IndexTTS 2 v1", "语音合成", "tts", 0.09, "秒", "reference", { minimum: 0.9 }),
  entry("mimo-v2.5-audio", "MiMo v2.5 Audio", "语音合成", "mimo", 0.04, "秒", "speech"),
  entry("sensevoice-small-int8", "SenseVoice Small · 转文字", "语音识别", "asr", 0.04, "秒", "source"),
  entry("minimax-music-v3.0-y", "MiniMax Music v3.0 Y", "音乐生成", "aim", 180, "百万 Token", "prompt", { tokenHold: 36 }),
  entry("suno_music-y", "Suno Music Y", "音乐生成", "aim", 50.4, "次"),
  entry("suno-v6-music", "Suno v6 Music", "音乐生成", "suno", 27, "批"),
  entry("suno-v6-furina", "Suno v6 · Furina", "角色音色", "suno", 50.4, "批"),
  entry("suno-v6-hutao", "Suno v6 · Hutao", "角色音色", "suno", 50.4, "批"),
  entry("suno-v6-ineffa", "Suno v6 · Ineffa", "角色音色", "suno", 50.4, "批"),
  entry("suno-v6-nahida", "Suno v6 · Nahida", "角色音色", "suno", 50.4, "批"),
  entry("suno-v6-voice", "Suno v6 · 音色", "音乐处理", "suno", 50.4, "批", "source"),
  entry("suno-v6-stems", "Suno v6 · 分轨", "音乐处理", "suno", 50.4, "批", "source"),
  entry("suno-v6-concat", "Suno v6 · 拼接", "音乐处理", "suno", 7.2, "批", "concat"),
  entry("suno-v6-assets", "Suno v6 · 素材", "音乐处理", "suno", 0, "批", "source"),
  entry("suno-v6", "Suno v6", "音乐生成", "suno_new", 18, "次"),
  entry("suno-v6-mini", "Suno v6 Mini", "音乐生成", "suno_new", 18, "次"),
  entry("suno-v6-wild", "Suno v6 Wild", "音乐生成", "suno_new", 18, "次"),
  entry("suno-v6.1", "Suno v6.1", "音乐生成", "suno_new", 18, "次"),
  entry("suno-v6.1-wild", "Suno v6.1 Wild", "音乐生成", "suno_new", 18, "次"),
  entry("suno-add-instrumental", "Suno · 加伴奏", "音乐编辑", "suno_new", 18, "次", "edit"),
  entry("suno-add-vocals", "Suno · 加人声", "音乐编辑", "suno_new", 18, "次", "edit"),
  entry("suno-cover", "Suno · 翻唱", "音乐编辑", "suno_new", 18, "次", "edit"),
  entry("suno-adjust-speed", "Suno · 变速", "音频工具", "suno_new", 1.3, "次", "speed"),
  entry("suno-audio-crop", "Suno · 裁剪", "音频工具", "suno_new", 1.3, "次", "crop"),
  entry("suno-audio-fade", "Suno · 淡入淡出", "音频工具", "suno_new", 1.3, "次", "fade"),
];
export function audioModel(id: unknown) {
  return audioCatalog.find(m => m.internal === id || m.id === id || m.upstream === id);
}
export function audioOptions(): AudioOption[] {
  return audioCatalog.map(({ id, name, group, rate, unit, input, minimum, tokenHold }) =>
    ({ id, name, group, rate, unit, input, minimum, tokenHold }));
}
