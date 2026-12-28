import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const eva = await import("../src/lib/eva.ts");
const budget = await import("../src/lib/eva-budget.ts");

// EVA-VERIFY-01 / EVA-FIX-01 behaviour tests (GPT 2026-12-28).
test("whitelist: only muse-video-2 verified; H3 paused both lines", () => {
  assert.equal(eva.evaVideoVerified("eva-muse-video-2"), true);
  assert.equal(eva.evaVideoVerified("eva-h3-video"), false);
  for (const m of eva.EVA_CATALOG.filter((x) => /h3/i.test(x.upstream)))
    assert.equal(eva.evaUpstreamUnavailable(m.id), true, m.id);
  assert.equal(eva.EVA_CATALOG.filter((x) => eva.evaUpstreamUnavailable(x.id)).length, 5);
  for (const m of eva.EVA_REQUEST_CATALOG.filter((x) => /^h3-/i.test(x.upstream)))
    assert.equal(eva.evaRequestUpstreamUnavailable(m.id), true, m.id);
});

test("Muse2 quote: 720P 5s = 7.2 credits (cost ¥0.40)", () => {
  const m = eva.evaModel("eva-muse-video-2");
  assert.equal(eva.evaQuoteCredits(m, "720P", 5), 7.2);
  const body = eva.evaVideoBody({ prompt: "p", imageBase64: "AAAA",
    imageMime: "image/jpeg", imageUrl: "https://keylife.cyou/api/frame/x",
    resolution: "720P", duration: 5, aspect: "9:16" }, "muse-video-2");
  assert.deepEqual(Object.keys(body).sort(),
    ["aspect_ratio", "model", "prompt", "reference_images", "resolution", "seconds"]);
});

test("fixed-duration Veo body omits seconds", () => {
  const body = eva.evaVideoBody({ prompt: "p", imageBase64: "AAAA",
    imageMime: "image/png", resolution: "720P", duration: 8, aspect: "16:9" }, "veo3.1-lite");
  assert.equal(body.seconds, undefined);
});

test("completed query returns official /content download url", async () => {
  Object.assign(process.env, { EVA_ENABLED: "true", EVA_ADMISSION: "open",
    EVA_API_KEY: "test-key", EVA_BUDGET_FEN: "1000", EVA_MAX_REQUESTS: "10" });
  delete process.env.EVA_MOCK; delete process.env.EVA_BASE_URL;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ status: "completed",
    url: "https://untrusted.example/x.mp4" });
  try {
    const r = await eva.evaAdapter.query("task-9");
    assert.equal(r.status, "completed");
    assert.equal(r.videoUrl, "https://api.eveapis.com/v1/videos/task-9/content");
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ["EVA_ENABLED", "EVA_ADMISSION", "EVA_API_KEY", "EVA_BUDGET_FEN", "EVA_MAX_REQUESTS"])
      delete process.env[k];
  }
});

test("budget claim + refundOnce idempotent with ledger confirmation", async () => {
  const rows = new Map();
  let consumed = 0;
  const db = { prepare(sql) { return { bind(...a) { return {
    async first() {
      if (sql.includes("UPDATE eva_budget")) {
        if (consumed + a[0] > 100) return null;
        consumed += a[0]; return { id: 1 };
      }
      return rows.has(a[0]) ? { ref: a[0] } : null;
    },
    async run() {
      if (rows.has(a[1])) throw Error("unique");
      rows.set(a[1], a);
    },
  }; } }; } };
  assert.equal(await budget.claimEvaBudget(db, 60), true);
  assert.equal(await budget.claimEvaBudget(db, 60), false);
  assert.equal(budget.creditsToCostFen(7.2), 40);
  assert.equal(await budget.refundOnce(db, "u1", "ref1", 0.6, "m"), true);
  assert.equal(await budget.refundOnce(db, "u1", "ref1", 0.6, "m"), true);
  assert.equal(rows.size, 1);
});

test("migration 0024 seeds eva_budget and claims in reserve trigger", () => {
  const sql = readFileSync("migrations/0024_eva_budget.sql", "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS eva_budget/);
  assert.match(sql, /SELECT 1,2000,100/);
  assert.match(sql, /UPDATE eva_budget SET consumed_fen=consumed_fen\+NEW\.reserved_cost_fen/);
  assert.match(sql, /NEW\.provider='eva' AND changes\(\)<>1/);
});
