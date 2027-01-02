import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const eva = await import("../src/lib/eva.ts");
const models = await import("../src/lib/models.ts");

test("EVA catalog: 59 per-second models across families", () => {
  assert.equal(eva.EVA_CATALOG.length, 59);
  const fam = {};
  for (const m of eva.EVA_CATALOG) fam[m.family] = (fam[m.family] ?? 0) + 1;
  assert.deepEqual(fam, { Seedance: 27, Muse: 8, "海螺H3": 5, "HappyWan/Wan": 6, "其他": 13 });
  assert.equal(new Set(eva.EVA_CATALOG.map((m) => m.id)).size, 59);
  assert.equal(models.EVA_MODELS.length, 59);
  assert.equal(models.EVA_TOKEN_MODELS.length, 11);
  assert.equal(eva.EVA_TOKEN_CATALOG.length, 11);
  assert.equal(models.ALL_VIDEO_MODELS.length, models.VIDEO_MODELS.length + 59 + 11 + 43);
  assert.equal(models.EVA_REQUEST_MODELS.length, 43);
  assert.equal(eva.EVA_REQUEST_CATALOG.length, 43);
  assert.equal(eva.evaRequestQuoteCredits(eva.evaRequestModel("eva-req-viduq4-preview"), "720P"), 18);
  assert.equal(eva.evaRequestQuoteCredits(eva.evaRequestModel("eva-req-seedance-2-6-request-line-p"), "4K"), 270);
  assert.equal(eva.evaRequestUnavailable(), "MODEL_REQUEST_DISABLED");
  assert.equal(models.videoCredits("eva-req-viduq4-preview", 16, "1080P"), 18);
});

test("EVA pricing: sale 1.8x cost, credits per second", () => {
  const muse = eva.evaModel("eva-muse-video-2");
  assert.equal(eva.evaCreditsPerSecond(muse, "720P"), 1.5); // ¥0.08*18=1.44 -> 1.5
  assert.equal(eva.evaQuoteCredits(muse, "720P", 10), 14.4);
  const j = eva.evaModel("eva-seedance-2-5-second-line-j");
  assert.equal(eva.evaQuoteCredits(j, "720P", 5), 36.9);
  assert.equal(eva.evaQuoteCredits(j, "999P", 5), null);
  assert.equal(models.videoCredits("eva-muse-video-2", 10), 14.4);
});

test("EVA spec validation: resolution/duration/aspect bounds", () => {
  assert.equal(eva.evaSpecOk("eva-seedance-2-5-second-line-j", "720P", 30, "2:3"), true);
  assert.equal(eva.evaSpecOk("eva-seedance-2-5-second-line-j", "720P", 31, "9:16"), false);
  assert.equal(eva.evaSpecOk("eva-seedance-2-5-second-line-j", "720P", 3, "9:16"), false);
  assert.equal(eva.evaSpecOk("eva-seedance-2-5-flash-second-line-l", "720P", 10, "9:16"), false);
  assert.equal(eva.evaSpecOk("eva-nope", "720P", 10, "9:16"), false);
  assert.equal(eva.EVA_ASPECTS.length, 11);
  assert.equal(models.VIDEO_ASPECTS.length, 11);
});

test("EVA closed by default: switches off, budget 0, unavailable", async () => {
  for (const k of ["EVA_ENABLED", "EVA_ADMISSION", "EVA_API_KEY", "EVA_BUDGET_FEN", "EVA_MAX_REQUESTS", "EVA_MOCK"])
    delete process.env[k];
  assert.equal(eva.evaRealEnabled(), false);
  assert.equal(eva.evaBudgetFen(), 0);
  assert.equal(eva.evaUnavailable(), "MODEL_DISABLED");
  await assert.rejects(
    eva.evaAdapter.submit({ modelId: "eva-muse-video-2", imageBase64: "x", imageMime: "image/png", prompt: "p", resolution: "720P", duration: 5 }),
    /disabled/);
});

test("EVA base/download host allowlist rejects redirects of the key", () => {
  delete process.env.EVA_BASE_URL;
  assert.equal(eva.evaBaseUrl(), "https://api.eveapis.com/v1");
  process.env.EVA_BASE_URL = "https://evil.example.com/v1";
  assert.equal(eva.evaBaseUrl(), null);
  delete process.env.EVA_BASE_URL;
  assert.equal(eva.evaDownloadUrl("https://api.eveapis.com/x.mp4").hostname, "api.eveapis.com");
  assert.throws(() => eva.evaDownloadUrl("https://evil.example.com/x.mp4"), /host/);
  assert.throws(() => eva.evaDownloadUrl("http://api.eveapis.com/x.mp4"), /host/);
});

test("migration 0019: 54 EVA rows enabled=0, not quotable", () => {
  const d = new DatabaseSync(":memory:");
  for (const f of ["0001_init", "0002_auth", "0007_auth_security", "0008_credits", "0009_paid_safety", "0010_delivery", "0011_xpivot", "0012_xpivot_health", "0013_xpivot_models", "0014_seedance25_per_request", "0015_seedance25_720_price", "0016_redeem90_cny", "0017_seedance25_tiers", "0018_seedance25_duration_aspect", "0019_eva_catalog", "0030_wan_prompt"])
    d.exec(readFileSync("migrations/" + f + ".sql", "utf8"));
  const row = d.prepare("SELECT count(*) n, sum(enabled) on_n FROM model_prices WHERE provider='eva'").get();
  assert.equal(row.n, 54);
  assert.equal(row.on_n, 0);
  const q = d.prepare("SELECT count(*) n FROM wan_quotes WHERE provider='eva'").get();
  assert.equal(q.n, 0);
  // idempotent re-apply
  d.exec(readFileSync("migrations/0019_eva_catalog.sql", "utf8"));
  assert.equal(d.prepare("SELECT count(*) n FROM model_prices WHERE provider='eva'").get().n, 54);
});
