// Integer micro-yuan billing (EVA-33 P0): 1 yuan = 1_000_000 micro,
// 1 fen = 10_000 micro. Catalog literals have <=4 decimal places, so
// rounding to micro at the catalog boundary is exact; all downstream
// math is safe-integer only (no float ceil, no epsilon patches).
export function yuanToMicro(yuan: number): number {
  if (!Number.isFinite(yuan) || yuan < 0) throw Error("money");
  return Math.round(yuan * 1_000_000);
}
export function ceilDiv(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b <= 0) throw Error("money");
  return Math.floor((a + b - 1) / b);
}
export interface MoneyQuote { costMicro: number; costFen: number; reservedFen: number; creditsTenths: number; credits: number }
export function quoteFromCostMicro(costMicro: number, overheadBps = 2000): MoneyQuote {
  const costFen = ceilDiv(costMicro, 10_000);
  const reservedFen = ceilDiv(costFen * (10_000 + overheadBps), 10_000);
  const creditsTenths = Math.max(1, ceilDiv(costMicro * 18, 100_000));
  return { costMicro, costFen, reservedFen, creditsTenths, credits: creditsTenths / 10 };
}
export function creditsTenthsToCostFen(tenths: number): number {
  return Math.max(1, ceilDiv(tenths * 5, 9));
}
