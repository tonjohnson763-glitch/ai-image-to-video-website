// SPEED-C: async EVA image generation via queue + B2 persistence.
// Claim is atomic (processing -> generating): duplicate queue messages
// or cron recovery can never call the supplier twice for one task.
import { refundOnce } from "./eva-budget";
import { evaImageGenerate, evaImageModel } from "./eva-llm";
import { fetchImageForDownload } from "./image-download";
import type { ObjectStore } from "./storage";

type Db = { prepare(sql: string): { bind(...a: unknown[]): { run(): Promise<{ meta?: { changes?: number } }>; first<T>(): Promise<T | null> } } };

export async function processEvaImageJob(env: { DB: Db; VIDEOS: ObjectStore }, taskId: string) {
  const db = env.DB;
  const claim = await db.prepare(
    "UPDATE image_tasks SET status='generating',updated_at=? WHERE id=? AND status='processing' AND mode='eva'")
    .bind(new Date().toISOString(), taskId).run();
  if (!claim.meta?.changes) return; // already claimed/finished
  const task = await db.prepare("SELECT * FROM image_tasks WHERE id=?").bind(taskId)
    .first<Record<string, string>>();
  const call = task?.eva_call_id
    ? await db.prepare("SELECT * FROM eva_calls WHERE id=?").bind(task.eva_call_id).first<Record<string, unknown>>()
    : null;
  if (!task || !call) return;
  const model = String(call.model_id), credits = Number(call.credits), userId = String(call.user_id);
  const now = () => new Date().toISOString();
  try {
    const images = await evaImageGenerate(model, task.prompt, task.aspect);
    const keys: string[] = [];
    for (const [i, src] of images.entries()) {
      const img = await fetchImageForDownload(src);
      const key = `images/${taskId}/${i}.${img.extension}`;
      await env.VIDEOS.put(key, img.bytes);
      keys.push("b2:" + key);
    }
    const payload = { id: taskId, status: "succeeded",
      images: keys.map((_, i) => `/api/image/download/${taskId}?index=${i}`),
      credits, prompt: task.prompt, aspect: task.aspect, mode: "eva",
      model: evaImageModel(model)?.name ?? model, createdAt: task.created_at };
    await db.prepare("UPDATE image_tasks SET status='succeeded',images_json=?,updated_at=? WHERE id=?")
      .bind(JSON.stringify(keys), now(), taskId).run();
    await db.prepare("UPDATE eva_calls SET state='succeeded',actual_cost_fen=NULL,result_json=?,updated_at=? WHERE id=?")
      .bind(JSON.stringify(payload), now(), String(call.id)).run()
      .catch(async () => {
        await db.prepare("UPDATE eva_calls SET state='delivery_pending',result_json=?,error='record_write_failed',updated_at=? WHERE id=?")
          .bind(JSON.stringify(payload), now(), String(call.id)).run().catch(() => {});
      });
  } catch (e) {
    const refunded = await refundOnce(db as never, userId, String(call.id), credits, model);
    const reason = e instanceof Error ? e.message.replace(/[^A-Za-z0-9 _.-]/g, "").slice(0, 80) : "upstream failed";
    await db.prepare("UPDATE eva_calls SET state=?,error=?,updated_at=? WHERE id=?")
      .bind(refunded ? "failed_refunded" : "refund_pending", reason, now(), String(call.id)).run().catch(() => {});
    await db.prepare("UPDATE image_tasks SET status='failed',error=?,updated_at=? WHERE id=?")
      .bind(reason, now(), taskId).run().catch(() => {});
  }
}
