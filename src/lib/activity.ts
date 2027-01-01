import { getDb } from "@/lib/db";

export async function touchActivity(
  id: string,
  now = Math.floor(Date.now() / 1000),
) {
  try {
    const day = Math.floor((now + 28800) / 86400) * 86400 - 28800;
    const db = await getDb();
    await db
      ?.prepare(
        "UPDATE users SET last_seen_at=? WHERE id=? AND disabled=0 AND (last_seen_at IS NULL OR last_seen_at<=? OR last_seen_at<?)",
      )
      .bind(now, id, now - 300, day)
      .run();
  } catch {
    /* Older schemas must not prevent authentication. */
  }
}
