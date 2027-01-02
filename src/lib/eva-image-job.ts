import { evaImageGenerate, evaImageModel, evaImageTokenBilledCredits } from "./eva-llm";
import { fetchImageForDownload } from "./image-download";
import { refundCall } from "./eva-settlement.ts";
import { paidAccessAllowed } from "./paid-access.ts";
import { sanitizeUpstreamDetail } from "./upstream-error.ts";
import type { Bindings } from "./paid";

type Env = Pick<Bindings, "DB" | "VIDEOS">;
type Task = {
  id: string; prompt: string; aspect: string; created_at: string; eva_call_id: string;
  model_id: string; credits: number; user_id: string; email: string;
  disabled: number; email_verified_at: string | null;
};

// A claim is safe to take over only BEFORE the durable dispatch fence.
// After that fence no queue delivery, cron or replay can contact EVA again.
export async function processEvaImageJob(env: Env, taskId: string) {
  const db = env.DB;
  const owner = crypto.randomUUID();
  const task = await db.prepare(`UPDATE image_tasks SET status='claimed',lease_owner=?,
    lease_until=unixepoch()+60,updated_at=? WHERE id=? AND mode='eva'
    AND (status='processing' OR (status='claimed' AND lease_until<=unixepoch()))
    AND EXISTS(SELECT 1 FROM eva_calls c WHERE c.id=image_tasks.eva_call_id
      AND c.state IN ('held','charged')) RETURNING eva_call_id`)
    .bind(owner, new Date().toISOString(), taskId).first<{eva_call_id:string}>();
  if (!task) return;
  const row = await db.prepare(`SELECT i.*,c.model_id,c.credits,u.email,u.disabled,u.email_verified_at
    FROM image_tasks i JOIN eva_calls c ON c.id=i.eva_call_id AND c.user_id=i.user_id
    JOIN users u ON u.id=i.user_id WHERE i.id=? AND i.lease_owner=?`)
    .bind(taskId, owner).first<Task>();
  if (!row) return;
  const allowed = !row.disabled && paidAccessAllowed({
    id: row.user_id, email: row.email, emailVerified: Boolean(row.email_verified_at),
  });
  const fence = await db.prepare(`UPDATE image_tasks SET status='generating',lease_until=unixepoch()+600,updated_at=?
    WHERE id=? AND status='claimed' AND lease_owner=? AND lease_until>unixepoch()
    AND EXISTS(SELECT 1 FROM eva_calls WHERE id=image_tasks.eva_call_id AND state IN ('held','charged'))
    RETURNING id, (SELECT count(*) FROM users WHERE id=image_tasks.user_id AND disabled=0
      AND email_verified_at IS NOT NULL) AS active`).bind(new Date().toISOString(), taskId, owner).first<{active:number}>();
  if (!fence) return;
  if (!allowed || !fence.active) return refundCall(db, row.eva_call_id, "inactive");
  const model = row.model_id;
  try {
    const { images, usage } = await evaImageGenerate(model, row.prompt, row.aspect);
    // Token models settle by actual usage capped at the hold; missing
    // usage settles at the hold and is recorded (never silently free).
    const tokenModel = Boolean(evaImageModel(model)?.tokenRates);
    const billed = tokenModel
      ? (evaImageTokenBilledCredits(model, usage, row.credits) ?? row.credits)
      : row.credits;
    if (tokenModel && !usage)
      console.error(JSON.stringify({ event: "eva_image_token_usage_missing", taskId, model }));
    const keys: string[] = [];
    for (const [i, src] of images.entries()) {
      const img = await fetchImageForDownload(src);
      const key = `images/${taskId}/${i}.${img.extension}`;
      await env.VIDEOS.put(key, img.bytes);
      keys.push("b2:" + key);
    }
    const payload = { id: taskId, status: "succeeded",
      images: keys.map((_, i) => `/api/image/download/${taskId}?index=${i}`),
      credits: billed, heldCredits: row.credits,
      ...(tokenModel ? { tokenBilling: true, usage: usage ?? null, usageMissing: !usage } : {}),
      prompt: row.prompt, aspect: row.aspect, mode: "eva",
      model: evaImageModel(model)?.name ?? model, createdAt: row.created_at };
    // 0028 updates the task and settles the ledger in this same transaction.
    await db.prepare(`UPDATE eva_calls SET state='succeeded',billed_credits=?,image_keys=?,result_json=?,updated_at=?
      WHERE id=? AND state IN ('held','charged') AND EXISTS(SELECT 1 FROM image_tasks
        WHERE id=? AND lease_owner=? AND status='generating')`)
      .bind(billed, JSON.stringify(keys), JSON.stringify(payload), new Date().toISOString(), row.eva_call_id, taskId, owner).run();
  } catch (e) {
    // No delivery. Persist sanitized upstream status/detail (2026-12-28
    // MJ failures stored only a generic code, undiagnosable).
    const detail = sanitizeUpstreamDetail(e instanceof Error ? e.message : String(e ?? ""));
    await refundCall(db, row.eva_call_id, detail ? `image_undelivered:${detail}`.slice(0, 280) : "image_undelivered");
  }
}

export async function recoverImages(env: Env) {
  const { results } = await env.DB.prepare(`SELECT id,status,eva_call_id FROM image_tasks
    WHERE mode='eva' AND ((status='processing' AND unixepoch(created_at)<=unixepoch()-120)
      OR (status='claimed' AND lease_until<=unixepoch())
      OR (status='generating' AND coalesce(lease_until,unixepoch(updated_at)+600)<=unixepoch()))
    ORDER BY created_at LIMIT 20`).bind().all<{id:string;status:string;eva_call_id:string}>();
  // Recover unacknowledged messages concurrently in small groups so one
  // slow provider does not prevent the entire recovery window from running.
  async function recover(task: (typeof results)[number]) {
    if (task.status === "generating") {
      // A killed Worker may have submitted. Release undelivered holds once,
      // never send another paid request. Legacy tasks have no lease column.
      await refundCall(env.DB, task.eva_call_id, "dispatch_expired");
    } else {
      await processEvaImageJob(env, task.id);
    }
  }
  for (let i = 0; i < results.length; i += 3)
    await Promise.all(results.slice(i, i + 3).map(recover));
}
