// Owner-only history deletion: DB row + stored objects, idempotent.
// A row belonging to someone else is indistinguishable from a missing
// row, so ids cannot be probed across accounts.
import type { Bindings } from "./paid";

type Db = Bindings["DB"];
type Store = { delete(key: string): Promise<unknown> } | null | undefined;

export async function deleteUserImageHistory(
  db: Db, store: Store, userId: string, id: string,
): Promise<{ deleted: boolean }> {
  const row = await db.prepare(
    "SELECT images_json FROM image_tasks WHERE id=? AND user_id=?",
  ).bind(id, userId).first<{ images_json: string | null }>();
  if (!row) return { deleted: false };
  let keys: string[] = [];
  try {
    const p = JSON.parse(row.images_json ?? "[]");
    if (Array.isArray(p)) keys = p.filter((x) => typeof x === "string");
  } catch { /* bad json: nothing to delete */ }
  if (store) for (const k of keys) if (k.startsWith("b2:")) await store.delete(k.slice(3));
  await db.prepare("DELETE FROM image_tasks WHERE id=? AND user_id=?").bind(id, userId).run();
  return { deleted: true };
}

export async function deleteUserVideoHistory(
  db: Db, store: Store, userId: string, id: string,
): Promise<{ deleted: boolean }> {
  const wan = await db.prepare(
    "SELECT id FROM wan_jobs WHERE id=? AND user_id=?",
  ).bind(id, userId).first<{ id: string }>();
  if (wan) {
    if (store) {
      await store.delete(id + ".mp4");
      await store.delete(id + ".json");
    }
    await db.prepare("DELETE FROM wan_jobs WHERE id=? AND user_id=?").bind(id, userId).run();
    return { deleted: true };
  }
  const task = await db.prepare(
    "SELECT id FROM generation_tasks WHERE id=? AND user_id=?",
  ).bind(id, userId).first<{ id: string }>();
  if (!task) return { deleted: false };
  await db.prepare("DELETE FROM generation_tasks WHERE id=? AND user_id=?").bind(id, userId).run();
  return { deleted: true };
}
