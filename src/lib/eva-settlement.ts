import type { Bindings } from "./paid";
type Db = Bindings["DB"];

// A durable intent precedes the ledger write. The terminal transition and
// credit movement are atomic (0028), including for pre-migration debits.
export async function refundCall(db: Db, ref: string, reason: string, heldOnly = false) {
  try {
    await db.prepare(`UPDATE eva_calls SET state='refund_pending',error=?,updated_at=?
      WHERE id=? AND (state='held' OR (?=0 AND state IN ('charged','delivery_pending')))`)
      .bind(reason, new Date().toISOString(), ref, heldOnly ? 1 : 0).run();
    await db.prepare(`UPDATE eva_calls SET state='failed_refunded',billed_credits=0,updated_at=?
      WHERE id=? AND state='refund_pending'`).bind(new Date().toISOString(), ref).run();
  } catch {
    console.error(JSON.stringify({ event: "eva_refund_pending", ref }));
  }
  return Boolean(await db.prepare(`SELECT id FROM eva_calls c WHERE id=? AND state='failed_refunded'
    AND ((c.business='audio' AND c.model_id='eva-audio-suno-v6-assets' AND c.credits=0)
      OR EXISTS(SELECT 1 FROM credit_ledger l WHERE l.user_id=c.user_id AND l.amount=c.credits AND
      ((c.held_credits IS NOT NULL AND l.kind='refund' AND l.ref=c.id) OR
       (c.held_credits IS NULL AND l.kind='grant' AND l.ref=c.id||'-refund'))))`)
    .bind(ref).first().catch(() => null));
}

// No provider POST from this sweep. Unverifiable new holds get a bounded
// review window, then a full release. Do not reprice old delivered calls.
export async function reconcileCalls(db: Db) {
  let results: {id:string;state:string}[];
  try {
  ({ results } = await db.prepare(`SELECT c.id,c.state FROM eva_calls c
    WHERE c.state='refund_pending'
    OR (c.business='llm' AND c.state='held' AND c.held_credits IS NOT NULL
      AND unixepoch(c.created_at)<=unixepoch()-180)
    OR (c.business='llm' AND c.held_credits IS NOT NULL AND c.state IN ('held','delivery_pending')
      AND COALESCE(c.policy_version,1)<2
      AND unixepoch(c.updated_at)<=unixepoch()-900)
    OR (c.business='llm' AND c.policy_version>=2 AND c.state IN ('held','delivery_pending')
      AND c.review_deadline_at IS NOT NULL AND c.review_deadline_at<=unixepoch())
    OR (c.business='audio' AND c.state='held' AND unixepoch(c.created_at)<=unixepoch()-900)
    OR (c.business='image' AND c.state IN ('charged','held')
      AND unixepoch(c.created_at)<=unixepoch()-900
      AND NOT EXISTS(SELECT 1 FROM image_tasks i WHERE i.eva_call_id=c.id))
    ORDER BY c.updated_at LIMIT 10`).bind().all<{id:string;state:string}>());
  } catch {
    // Pre-0035 schema: legacy sweep only.
    ({ results } = await db.prepare(`SELECT c.id,c.state FROM eva_calls c
    WHERE c.state='refund_pending'
    OR (c.business='llm' AND c.state='held' AND c.held_credits IS NOT NULL
      AND unixepoch(c.created_at)<=unixepoch()-180)
    OR (c.business='llm' AND c.held_credits IS NOT NULL AND c.state IN ('held','delivery_pending')
      AND unixepoch(c.updated_at)<=unixepoch()-900)
    OR (c.business='audio' AND c.state='held' AND unixepoch(c.created_at)<=unixepoch()-900)
    OR (c.business='image' AND c.state IN ('charged','held')
      AND unixepoch(c.created_at)<=unixepoch()-900
      AND NOT EXISTS(SELECT 1 FROM image_tasks i WHERE i.eva_call_id=c.id))
    ORDER BY c.updated_at LIMIT 10`).bind().all<{id:string;state:string}>());
  }
  for (const call of results) {
    if (!await refundCall(db, call.id, "unverified_release", call.state === "held"))
      console.error(JSON.stringify({ event: "eva_refund_retry_failed", ref: call.id }));
  }
}
