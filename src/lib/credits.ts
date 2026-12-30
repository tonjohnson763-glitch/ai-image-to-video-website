// Credits are billed at 0.1 granularity; raw float arithmetic leaks tails
// like 89.30000000000001 into balances and prices. Always round for display
// and API output.
export function roundCredits(n: number): number {
  return Math.round((Number(n) || 0) * 10) / 10;
}

export function formatCredits(n: number): string {
  const r = roundCredits(n);
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

// Integer-tenths arithmetic: 1 credit = 10 units. All comparisons and
// balance math at 0.1 granularity go through integers, never raw floats
// (91.8 - 86.4 = 5.3999999999999915 must still afford a 5.4 charge).
export function creditsToTenths(n: number): number {
  return Math.round((Number(n) || 0) * 10);
}
export function tenthsToCredits(t: number): number {
  return Math.round(Number(t) || 0) / 10;
}
export function canAfford(balance: number, cost: number): boolean {
  return creditsToTenths(balance) >= creditsToTenths(cost);
}
