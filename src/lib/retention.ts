import type { Bindings } from "./paid";

// Only terminal rows qualify. Never infer orphanhood from a failed lookup.
export async function cleanExpired(env: Bindings) {
  for (const kind of ["input", "video"] as const) {
    const marker = kind === "input" ? "input_removed_at" : "video_removed_at";
    const eligible =
      kind === "input"
        ? "state IN ('completed','failed') AND terminal_at<=unixepoch()-86400"
        : "state='completed' AND video_expires_at<=unixepoch()";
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
  // Upload normally follows D1 creation. Sweep only unreferenced app inputs.
  if (!env.VIDEOS.list) return;
  const state = await env.DB.prepare("SELECT cursor FROM wan_cleanup_cursor WHERE id=1")
    .bind()
    .first<{ cursor: string | null }>();
  const page = await env.VIDEOS.list({ limit: 6, cursor: state?.cursor ?? undefined });
  for (const { key, uploaded } of page.objects) {
    if (!/^hw-[a-f0-9-]{36}\.json$/.test(key) || !(uploaded.getTime() + 86400000 <= Date.now()))
      continue;
    if (!(await env.DB.prepare("SELECT id FROM wan_jobs WHERE id=?").bind(key.slice(0, -5)).first()))
      await env.VIDEOS.delete(key);
  }
  await env.DB.prepare("UPDATE wan_cleanup_cursor SET cursor=? WHERE id=1")
    .bind(page.truncated ? (page.cursor ?? null) : null)
    .run();
}
