// Enable this entrypoint and the commented bindings together after approval.
import app from "./.open-next/worker.js";
export * from "./.open-next/worker.js";
import { processJob, timeout } from "./src/lib/paid";

const worker = {
  ...app,
  async queue(batch, env) {
    for (const message of batch.messages) {
      try {
        await processJob(env, message.body);
        message.ack();
      } catch {
        // Exceed the transfer lease so a failed R2 write can be retried even without cron.
        message.retry({ delaySeconds: 80 });
      }
    }
  },
  async scheduled(event, env) {
    // Recover lost sends and flag ambiguous submissions without reordering.
    const { results } = await env.DB.prepare(
      `SELECT id FROM wan_jobs
      WHERE (state IN ('sending','queued','polling','copying') AND coalesce(review_until,created+?)<=unixepoch())
      OR (state IN ('polling','copying') AND next_poll<=unixepoch()-15)
      OR (state='queued' AND created<=unixepoch()-60) LIMIT 100`,
    )
      .bind(timeout)
      .all();
    await Promise.all(results.map(({ id }) => processJob(env, id)));
  },
};
export default worker;
