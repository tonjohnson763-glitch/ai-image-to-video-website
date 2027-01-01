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
test("legacy approval excludes new review candidates (Jordan 2026-12-28)", () => {
  for (const m of [...eva.EVA_CATALOG, ...eva.EVA_REQUEST_CATALOG]) {
    assert.equal(eva.evaVideoVerified(m.id), !["eva-kling-45-preview-02", "eva-req-seedance-25-regular-02", "eva-req-seedance-26-regular-01"].includes(m.id), m.id);
    assert.equal(eva.evaUpstreamUnavailable(m.id),
      ["eva-kling-4-5-preview-a", "eva-seedance-2-0-mini-second-special", "eva-magi-2"].includes(m.id), m.id); // 2026-12-30/31: EVA下架标暂不可用
    assert.equal(eva.evaRequestUpstreamUnavailable(m.id), m.unavailable === true, m.id); // 2026-12-29: 5个上游ID消失标暂不可用
  }
  assert.equal(eva.evaVideoVerified("nope"), false);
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

const contentUrl = "https://api.eveapis.com/v1/videos/task/content";
for (const [adapter, keyName, expected] of [
  [eva.evaAdapter, "EVA_API_KEY", "second"],
  [eva.evaRequestAdapter, "EVA_REQUEST_API_KEY", "request"],
]) {
  test(`download uses only ${keyName}`, async (t) => {
    const original = process.env;
    t.after(() => { process.env = original; });
    process.env = { ...original, EVA_ENABLED: "true", EVA_MOCK: "0",
      EVA_BASE_URL: "", EVA_DOWNLOAD_HOSTS: "", EVA_API_KEY: " second ",
      EVA_REQUEST_API_KEY: " request " };
    const bytes = new TextEncoder().encode("0000ftyp0000");
    const fetchMock = t.mock.method(globalThis, "fetch", async (_url, init) => {
      assert.equal(init.headers.Authorization, "Bearer " + expected);
      return new Response(bytes, { headers: {
        "content-type": "video/mp4", "content-length": String(bytes.length),
      } });
    });
    assert.deepEqual(await adapter.download(contentUrl), bytes);
    assert.equal(fetchMock.mock.callCount(), 1);
    for (const value of [undefined, "", "   "]) {
      if (value === undefined) delete process.env[keyName];
      else process.env[keyName] = value;
      await assert.rejects(adapter.download(contentUrl), new RegExp("missing " + keyName));
    }
    assert.equal(fetchMock.mock.callCount(), 1);
  });
}
