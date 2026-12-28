import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// Classifier is plain TS with no imports: strip types crudely is risky, so
// assert on source + behaviour via the same regex contract.
const src = readFileSync("src/lib/upstream-error.ts", "utf8");
const paid = readFileSync("src/lib/paid.ts", "utf8");
const catalog = readFileSync("src/lib/eva-catalog.ts", "utf8");

test("definitive rejection: plain 4xx refunds; 409/429/5xx stays unknown (EVA-FIX-01)", () => {
  assert.match(src, /isDefinitiveSubmitRejection/);
  assert.match(src, /status >= 400 && status < 500/);
  assert.match(src, /\[408, 409, 425, 429\]/);
  // paid.ts: all three submit paths (xpivot/eva/happywan) auto-refund
  assert.equal((paid.match(/isDefinitiveSubmitRejection\(error\)\) return failRejected/g) || []).length, 3);
  assert.match(paid, /state='failed',manual_ref=\?,reason=\?/);
  assert.match(paid, /auto-refund:/);
});

test("delisted: muse-video-2.0 (no channel) out of catalog, siblings remain", () => {
  assert.doesNotMatch(catalog, /"id": "eva-muse-video-2-0",/);
  assert.match(catalog, /"id": "eva-muse-video-2-0-l",/);
});

test("migration 0022 disables the delisted price row only", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of [
    "0001_init", "0002_auth", "0007_auth_security", "0008_credits",
    "0009_paid_safety", "0010_delivery", "0011_xpivot", "0012_xpivot_health",
    "0013_xpivot_models", "0014_seedance25_per_request",
    "0015_seedance25_720_price", "0016_redeem90_cny",
    "0017_seedance25_tiers", "0018_seedance25_duration_aspect", "0030_wan_prompt",
    "0019_eva_catalog", "0020_price01_open_all", "0021_decimal_credits",
    "0022_delist_no_channel",
  ]) db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  const row = db.prepare("SELECT enabled FROM model_prices WHERE model='eva-muse-video-2-0'").get();
  assert.equal(row.enabled, 0);
  const sibling = db.prepare("SELECT enabled FROM model_prices WHERE model='eva-muse-video-2-0-l'").get();
  assert.equal(sibling.enabled, 1);
});
