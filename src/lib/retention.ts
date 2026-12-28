import type { Bindings } from "./paid";

// Only terminal rows qualify. Never infer orphanhood from a failed lookup.
export async function cleanExpired(env: Bindings) {
  for (const kind of ["input", "video"] as const) {
    const marker = kind === "input" ? "input_removed_at" : "video_removed_at";
    const eligible =
      kind === "input"
        ? "state IN ('completed','failed') AND terminal_at<=unixepoch()-86400"
        : "((state='completed' AND video_expires_at<=unixepoch()) OR (state='failed' AND copy_started_at IS NOT NULL))";
    const where = `${marker} IS NULL AND ${eligible}`;
    const { results } = await env.DB.prepare(
      `SELECT id FROM wan_jobs WHERE ${where} ORDER BY terminal_at LIMIT 4`,
    )
      .bind()
      .all<{ id: string }>();
    for (const { id } of results) {
      await env.VIDEOS.delete(id + (kind === "input" ? ".json" : ".mp4"));
      // R2 delete is idempotent. If D1 fails, the next tick repeats the delete.
      await env.DB.prepare(`UPDATE wan_jobs SET ${marker}=unixepoch() WHERE id=? AND ${where}`)
        .bind(id)
        .run();
    }
  }
  // Upload normally follows D1 creation. Sweep unreferenced inputs and late video writes.
  if (!env.VIDEOS.list) return;
  const state = await env.DB.prepare("SELECT cursor FROM wan_cleanup_cursor WHERE id=1")
    .bind()
    .first<{ cursor: string | null }>();
  const cursor = state?.cursor ?? undefined;
  const page = await env.VIDEOS.list({ limit: 6, cursor });
  // Preserve the last durable checkpoint when the provider cannot advance.
  if (page.truncated && (!page.cursor || page.cursor === cursor)) throw Error("storage_list_cursor");
  for (const { key, uploaded } of page.objects) {
    // A late put can finish after the marker was written, even after a worker crash.
    // Recheck listed objects irrespective of markers. Failed/completed are immutable.
    if (/^(?:hw|xp)-[a-f0-9-]{36}\.mp4$/.test(key)) {
      const removable = await env.DB.prepare(
        "SELECT id FROM wan_jobs WHERE id=? AND (state='failed' OR (state='completed' AND video_expires_at<=unixepoch()))",
      )
        .bind(key.slice(0, -4))
        .first();
      if (removable) await env.VIDEOS.delete(key);
      continue;
    }
    if (!/^(?:hw|xp)-[a-f0-9-]{36}\.json$/.test(key) || !(uploaded.getTime() + 86400000 <= Date.now()))
      continue;
    if (!(await env.DB.prepare("SELECT id FROM wan_jobs WHERE id=?").bind(key.slice(0, -5)).first()))
      await env.VIDEOS.delete(key);
  }
  await env.DB.prepare("UPDATE wan_cleanup_cursor SET cursor=? WHERE id=1")
    .bind(page.truncated ? (page.cursor ?? null) : null)
    .run();
}

// EVA images are retained 7 days. Cron deletes the B2 objects and marks
// the task expired; download returns 410 after the deadline even before
// the next tick. Idempotent: a failed delete retries next tick because
// the row is only marked after its objects are gone.
export const IMAGE_RETENTION_MS = 7 * 86400_000;
export async function cleanExpiredImages(env: Bindings) {
  const cutoff = new Date(Date.now() - IMAGE_RETENTION_MS).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id,images_json FROM image_tasks
     WHERE mode='eva' AND status='succeeded' AND created_at<=?
     ORDER BY created_at LIMIT 20`,
  ).bind(cutoff).all<{ id: string; images_json: string | null }>();
  for (const row of results) {
    let keys: string[] = [];
    try { const p = JSON.parse(row.images_json ?? "[]"); if (Array.isArray(p)) keys = p.filter((x) => typeof x === "string"); } catch { /* bad json: nothing to delete */ }
    for (const k of keys) if (k.startsWith("b2:")) await env.VIDEOS.delete(k.slice(3));
    await env.DB.prepare(
      `UPDATE image_tasks SET status='expired',images_json='[]',
       error='图片已超过7天保留期，已清理',updated_at=? WHERE id=? AND status='succeeded'`,
    ).bind(new Date().toISOString(), row.id).run();
  }
  return results.length;
}
