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
