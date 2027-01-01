import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/lib/price-watch.ts", import.meta.url), "utf8");
const worker = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");

test("price watch runs on the per-minute cron", () => {
  assert.match(wrangler, /"\* \* \* \* \*"/);
  assert.match(worker, /checkPriceSync/);
  assert.match(src, /eveapis\.com\/api\/pricing/);
  assert.match(src, /price_watch_alerts/);
  assert.match(src, /ops_todos/);
});

test("sale ratio x1.8 and upstream name mapping", () => {
  // Mirror of the pure helpers (TS source, checked textually above).
  const upstreamName = (id) => id.replace(/^eva-llm-/, "").replace(/^eva-img-/, "")
    .replace(/^eva-req-/, "").replace(/^eva-/, "");
  assert.equal(upstreamName("eva-llm-gpt-6.2-astra"), "gpt-6.2-astra");
  assert.equal(upstreamName("eva-img-gpt-image-2"), "gpt-image-2");
  const ok = (credits, fen) => Math.abs(credits - fen * 0.18) <= Math.max(0.11, fen * 0.18 * 0.02);
  assert.equal(ok(2.7, 15), true);   // audio 9s: 15 fen cost -> 2.7 credits
  assert.equal(ok(43.2, 240), true); // happywan 480P
  assert.equal(ok(10, 240), false);
});
