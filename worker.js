// Enable this entrypoint and the commented bindings together after approval.
import { privateHeaders } from "./src/lib/private-api";
import { cleanExpired } from "./src/lib/retention";
import app from "./.open-next/worker.js";
export * from "./.open-next/worker.js";
import { processJob, timeout } from "./src/lib/paid";
import { b2Storage } from "./src/lib/storage";
// B2 default store; bound R2 VIDEOS overrides when present.
const withStorage = (env) => env.VIDEOS ? env : { ...env, VIDEOS: b2Storage(undefined, undefined) ?? b2Storage(env) };

const worker = {
  ...app,
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (
      url.pathname === "/api/admin" &&
      request.method === "POST" &&
      request.headers.get("origin") !== url.origin
    )
      return Response.json(
        { error: "来源校验失败" },
        { status: 403, headers: privateHeaders },
      );
    const response = await app.fetch(request, env, ctx);
    if (!url.pathname.startsWith("/api/")) return response;
    const privateResponse = new Response(response.body, response);
    for (const [key, value] of Object.entries(privateHeaders)) privateResponse.headers.set(key, value);
    return privateResponse;
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      try {
        await processJob(withStorage(env), message.body);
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
      OR (state='queued' AND created<=?-60) LIMIT 100`,
    )
      .bind(timeout, Math.floor(event.scheduledTime / 1000))
      .all();
    await Promise.all([cleanExpired(withStorage(env)), ...results.map(({ id }) => processJob(withStorage(env), id))]);
  },
};
export default worker;
