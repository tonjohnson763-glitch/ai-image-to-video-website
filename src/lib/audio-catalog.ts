// Only public fields cross the client boundary. Unit prices are already in credits.
export type AudioUnit = "千字" | "秒" | "百万 Token" | "批" | "次";
export type AudioInput = "prompt" | "speech" | "reference" | "source" | "edit" | "concat" | "crop" | "fade" | "speed";
export interface AudioOption {
  id: string;
  name: string;
  group: string;
  unit: AudioUnit;
  rate: number;
  minimum?: number;
  tokenHold?: number;
  input: AudioInput;
}
function roundCredits(value: number) {
  return Math.ceil(value * 10 - 1e-9) / 10;
}
export function audioHold(model: AudioOption, prompt: string, seconds: number) {
  if (model.tokenHold) return model.tokenHold;
  if (model.rate === 0) return 0;
  const units = model.unit === "千字" ? Array.from(prompt.trim()).length / 1000
    : model.unit === "秒" ? seconds * 1.5 : 1;
  return Math.max(model.minimum ?? 0.1, roundCredits(model.rate * units));
}
export function settleAudio(model: AudioOption, hold: number, duration?: number, tokens?: number) {
  const units = model.unit === "百万 Token" ? (tokens ?? 0) / 1e6
    : model.unit === "秒" ? duration : undefined;
  if (model.unit !== "秒" && model.unit !== "百万 Token") return hold;
  // Unknown metering must not turn the reservation into a charge.
  if (!units || !Number.isFinite(units) || units < 0) return null;
  return Math.min(hold, Math.max(model.minimum ?? 0.1, roundCredits(units * model.rate)));
}
