// EVA LLM settlement policy. All token models pad hidden system input.
export const ASTRA_ID = "eva-llm-gpt-6.3-astra";
export function astraCap(env: Record<string,string|undefined> = process.env): number {
  const v = Number(env.EVA_ASTRA_OUTPUT_CAP ?? 1000);
  return [1000,2000,4000].includes(v) ? v : 1000;
}
export function outputCap(modelId: string): number {
  return modelId === ASTRA_ID ? astraCap() : 1000;
}
export function inputPad(_modelId: string): number {
  return 4096;
}
export function lengthBillingEnabled(env: Record<string,string|undefined> = process.env): boolean {
  return env.EVA_ASTRA_LENGTH_BILLING !== "false";
}
