// EVA independent cumulative budget (EVA-FIX-01): one D1 row claimed
// atomically across video/language/image. Consumed budget is never
// reused after refunds/failures; raising it needs a migration/admin
// update, not an env var. Seeded in migration 0024 from existing EVA
// jobs; cap = verified EVA balance ¥20 = 2000 fen, 100 requests.
type Db = {
  prepare(sql: string): {
    bind(...args: unknown[]): {
      first<T>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
  };
};
export async function claimEvaBudget(db: Db, costFen: number): Promise<boolean> {
  if (!Number.isSafeInteger(costFen) || costFen <= 0) return false;
  try {
    const row = await db.prepare(
      `UPDATE eva_budget SET consumed_fen=consumed_fen+?,
        consumed_requests=consumed_requests+1
       WHERE id=1 AND consumed_fen+?<=budget_fen
        AND consumed_requests<max_requests RETURNING id`,
    ).bind(costFen, costFen).first<{ id: number }>();
    return Boolean(row);
  } catch {
    return false; // table missing/unready: fail closed, no charge
  }
}
// Sale credits -> purchase cost fen (sale = cost x1.8, 1 yuan = 10 cr).
import { creditsTenthsToCostFen } from "./money.ts";
export function creditsToCostFen(credits: number): number {
  return creditsTenthsToCostFen(Math.round(credits * 10));
}
// Idempotent refund with ledger confirmation: returns true only when
// the grant row exists after the attempt (pre-existing counts).
export async function refundOnce(
  db: Db, userId: string, ref: string, credits: number, reason: string,
): Promise<boolean> {
  const refundRef = ref + "-refund";
  try {
    await db.prepare(
      "INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES(?,?,'grant',?,?)",
    ).bind(userId, refundRef, credits, reason).run();
  } catch { /* unique index: already refunded, confirm below */ }
  try {
    const row = await db.prepare(
      "SELECT ref FROM credit_ledger WHERE ref=? AND kind='grant'",
    ).bind(refundRef).first<{ ref: string }>();
    return Boolean(row);
  } catch {
    return false;
  }
}
