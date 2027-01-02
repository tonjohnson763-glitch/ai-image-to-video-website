import { applyPrivateHeaders, privateHeaders } from "./src/lib/private-api";
import { cleanExpired, cleanExpiredImages } from "./src/lib/retention";
import app from "./.open-next/worker.js";
export * from "./.open-next/worker.js";
import { processJob, timeout } from "./src/lib/paid";
import { reconcileCalls } from "./src/lib/eva-settlement";
import { checkPriceSync } from "./src/lib/price-watch";
import { processEvaImageJob, recoverImages } from "./src/lib/eva-image-job";
import { storageFromEnv } from "./src/lib/storage";
import { adminOriginAllowed } from "./src/lib/admin-origin";
// B2 default store; bound R2 VIDEOS overrides when present.
function withStorage(env) {
  const VIDEOS = storageFromEnv(env);
  if (!VIDEOS) throw Error("storage_unavailable");
  return env.VIDEOS ? env : { ...env, VIDEOS };
}

const worker = {
  ...app,
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (
      url.pathname === "/api/admin" &&
      request.method === "POST" &&
      !adminOriginAllowed(url.host, request.headers.get("origin"))
    )
      return Response.json(
        { error: "来源校验失败" },
        { status: 403, headers: privateHeaders },
      );
    const response = await app.fetch(request, env, ctx);
    if (!url.pathname.startsWith("/api/")) {
      if (!/^text\/html\b/i.test(response.headers.get("content-type") ?? "")) return response;
      const page = new Response(response.body, response);
      if (!/\bno-store\b/i.test(page.headers.get("cache-control") ?? "")) {
        page.headers.set("Cache-Control", "private, no-cache, max-age=0, must-revalidate");
      }
      return page;
    }
    let body = response.body;
    // Workers derive Content-Length from the stream, ignoring a manually set
    // header. Restore the exact partial length after OpenNext wraps the body.
    if (body && response.status === 206 && response.headers.get("content-type") === "video/mp4"
        && typeof globalThis.FixedLengthStream === "function") {
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
      if (match && Number(match[1]) <= Number(match[2]) && Number(match[2]) < Number(match[3])) {
        const stream = new globalThis.FixedLengthStream(Number(match[2]) - Number(match[1]) + 1);
        // A cancelled seek also cancels the source via pipeTo.
        ctx.waitUntil(body.pipeTo(stream.writable).catch(() => {}));
        body = stream.readable;
      }
    }
    const privateResponse = new Response(body, response);
    applyPrivateHeaders(privateResponse);
    return privateResponse;
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      try {
        for (const [k, v] of Object.entries(env)) if (typeof v === "string") process.env[k] = v;
        if (typeof message.body === "string" && message.body.startsWith("eva-image:"))
          await processEvaImageJob(withStorage(env), message.body.slice(10));
        else await processJob(withStorage(env), message.body);
        message.ack();
      } catch {
        // Exceed the transfer lease so a failed R2 write can be retried even without cron.
        message.retry({ delaySeconds: 80 });
      }
    }
  },
  async scheduled(event, env) {
    for (const [k, v] of Object.entries(env)) if (typeof v === "string") process.env[k] = v;
    // Ledger reconciliation should also run when object storage is down.
    const results = await Promise.allSettled([reconcileCalls(env.DB), recoverMedia(event, env), checkPriceSync(env, event.scheduledTime)]);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  },
};
export default worker;

async function recoverMedia(event, env) {
  // Recover lost sends and flag ambiguous submissions without reordering.
  const { results } = await env.DB.prepare(
    `SELECT id FROM wan_jobs
    WHERE (state IN ('sending','queued','polling','copying') AND coalesce(review_until,created+?)<=unixepoch())
    OR (state IN ('polling','copying') AND next_poll<=unixepoch()-15)
    OR (state='queued' AND created<=?-60) LIMIT 100`,
  )
    .bind(timeout, Math.floor(event.scheduledTime / 1000))
    .all();
  const bound = withStorage(env);
  await Promise.all([cleanExpired(bound), cleanExpiredImages(bound), ...results.map(({ id }) => processJob(bound, id)),
    recoverImages(bound)]);
}
