import test from "node:test";
import assert from "node:assert/strict";
import { migrateLegacyModelId, videoCredits } from "../src/lib/public-models.ts";
import { sanitizePublicModel } from "../src/lib/public-model.ts";

test("legacy canvas model ids migrate to public ids via catalog", () => {
  const video = new Set(["v-seedance-2-6", "vr-h3-dialogue", "v-seedance25-720"]);
  assert.equal(migrateLegacyModelId(video, "eva-seedance-2-6"), "v-seedance-2-6");
  assert.equal(migrateLegacyModelId(video, "eva-req-h3-dialogue"), "vr-h3-dialogue");
  assert.equal(migrateLegacyModelId(video, "xpivot-seedance25-720"), "v-seedance25-720");
  assert.equal(migrateLegacyModelId(video, "v-seedance-2-6"), "v-seedance-2-6");
  assert.equal(migrateLegacyModelId(video, "unknown-model"), "unknown-model");
  assert.equal(migrateLegacyModelId(video, undefined), undefined);
  const image = new Set(["img-mango-4"]);
  assert.equal(migrateLegacyModelId(image, "eva-img-mango-4"), "img-mango-4");
});

test("per-second quote matches server charge math", () => {
  const pub = sanitizePublicModel({
    id: "eva-x", name: "X", desc: "", credits5s: 4.7, billing: "second",
    creditsPerSecond: 0.9396, creditsPerSecondByResolution: { "720P": 0.9396 },
    minDuration: 4, maxDurationSec: 30, aspects: ["9:16"], maxDuration: "", audio: false,
  });
  // Server: ceil(0.9396 * 5 * 10 - 1e-9) / 10 = 4.7
  assert.equal(videoCredits([pub], pub.id, 5, "720P"), 4.7);
  assert.equal(videoCredits([pub], pub.id, 10, "720P"), 9.4);
});
