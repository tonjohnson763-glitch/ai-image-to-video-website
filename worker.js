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
        message.retry({ delaySeconds: 15 });
      }
    }
  },
  async scheduled(event, env) {
    // Recover lost sends and expire ambiguous submissions without reordering.
    const { results } = await env.DB.prepare(
      `SELECT id FROM wan_jobs
      WHERE (state IN ('sending','queued','polling') AND created<=unixepoch()-?)
      OR (state='polling' AND next_poll<=unixepoch()-15)
      OR (state='queued' AND created<=unixepoch()-60) LIMIT 100`,
    )
      .bind(timeout)
      .all();
    await Promise.all(results.map(({ id }) => processJob(env, id)));
  },
};
export default worker;
