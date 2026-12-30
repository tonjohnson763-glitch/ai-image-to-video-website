// P0 display layer (GPT Keylife-P0-V1.0): dual credits/yuan quote,
// refund wording, 24h success-rate thresholds. Pure functions only;
// pricing formula unchanged (purchase x1.8, 1 yuan = 10 credits).
export function creditsToTenths(credits: number): number | null {
  if (!Number.isFinite(credits) || credits <= 0) return null;
  const t = Math.round(credits * 10);
  return Number.isSafeInteger(t) && t > 0 ? t : null;
}
export function formatEquivalentYuan(credits: number): string | null {
  const t = creditsToTenths(credits);
  if (t === null) return null;
  return "¥" + (t / 100).toFixed(2); // 0.1 credit = 1 fen
}
export function quoteSummary(credits: number): string {
  const y = formatEquivalentYuan(credits);
  if (y === null) return "价格待核实";
  const c = Number.isInteger(credits) ? String(credits) : credits.toFixed(1);
  return `预计 ${c} 积分（约 ${y}）`;
}
export const REFUND_NOTICE = "提交后先冻结积分。成功按规则结算，确认失败自动退回。结果待核对时请勿重复提交。";
export type StatsState = "empty" | "small" | "limited" | "shown";
export interface StatsDto { state: StatsState; n: number | null; success: number | null; ratePermille: number | null; label: string }
export function statsDto(success: number, failure: number): StatsDto {
  const n = success + failure;
  if (n === 0) return { state: "empty", n: 0, success: null, ratePermille: null, label: "近24小时 · 暂无样本（0单）" };
  if (n < 10) return { state: "small", n: null, success: null, ratePermille: null, label: "近24小时 · 样本不足（少于10单）" };
  if (n < 30) return { state: "limited", n, success: null, ratePermille: null, label: `近24小时 · 样本较少（${n}单）` };
  const permille = Math.round((success / n) * 1000);
  const pct = success === n ? "100.0%" : success === 0 ? "0.0%" : permille >= 1000 ? ">99.9%" : permille <= 0 ? "<0.1%" : (permille / 10).toFixed(1) + "%";
  return { state: "shown", n, success, ratePermille: permille, label: `近24小时成功率 ${pct} · ${n}单` };
}
