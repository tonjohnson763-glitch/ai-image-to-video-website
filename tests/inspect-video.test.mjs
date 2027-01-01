import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const models = await import("../src/lib/models.ts");
const eva = await import("../src/lib/eva.ts");
const { modelLimit } = await import("../src/lib/model-limits.ts");

test("video menu minimum agrees with server quotes for every admitted EVA tier", () => {
  for (const m of [...models.EVA_MODELS, ...models.EVA_REQUEST_MODELS]) {
    if (m.unavailable) {
      assert.equal(models.videoStartingPrice(m), "暂不可用");
      continue;
    }
    if (!eva.evaVideoVerified(m.id)) continue;
    const prices = [];
    for (let d = m.minDuration; d <= m.maxDurationSec; d++) {
      for (const r of m.resolutions) {
        if (!eva.evaVideoSpecVerified(m.id, r, d, "9:16")) continue;
        const cost = m.billing === "second" ? eva.evaQuoteCredits(eva.evaModel(m.id), r, d)
          : eva.evaRequestQuoteCredits(eva.evaRequestModel(m.id), r);
        prices.push(cost);
      }
    }
    assert.equal(parseFloat(models.videoStartingPrice(m)), Math.min(...prices), m.id);
  }
  const line = models.EVA_REQUEST_MODELS.find(m => m.id === "eva-req-seedance-2-0-request-line-d");
  assert.equal(models.videoStartingPrice(line), "23.4积分/条起");
  assert.deepEqual(line.resolutions.map(r => models.videoCredits(line.id, 5, r)), [23.4,45,86.4,234]);
});

test("batch summary distinguishes HappyWan unit and total without float tails", () => {
  const unit = models.videoCredits("eva-req-happywan-720p", 5, "720P");
  assert.equal(models.batchPrice(unit, 2).label, "单价 81 积分 × 2 条，合计 162 积分");
  assert.equal(models.batchPrice(23.4, 3).total, 70.2);
});

test("video limits follow the same first/last frame gate as upload inputs", () => {
  for (const m of [...models.EVA_MODELS, ...models.EVA_REQUEST_MODELS]) {
    const note = modelLimit(m.id, m.supportsFirstLastFrame);
    assert.doesNotMatch(note, /参考(图|视频|音频|合计)≤/);
    assert.match(note, m.supportsFirstLastFrame ? /首帧、尾帧各 1 张/ : /仅可上传 1 张参考图/);
  }
});

test("MODEL-INFO-01 advisories leave H3 and Seedream available", async () => {
  const { stabilityNote } = await import("../src/lib/model-limits.ts");
  const { EVA_IMAGE_PUBLIC } = await import("../src/lib/eva-public-catalog.ts");
  const h3 = models.ALL_VIDEO_MODELS.filter(m => m.name.includes("H3"));
  assert.equal(h3.length, 18);
  for (const m of h3) {
    // 2026-12-30: 7 catalog-missing H3 lines carry the targeted warning.
    if (["eva-req-h3-20s-landscape","eva-req-h3-20s-portrait","eva-req-h3-30s-portrait","eva-req-h3-dialogue","eva-req-h3-enhance","eva-req-h3-enhance-fast","eva-req-h3-text-2k"].includes(m.id))
      assert.match(stabilityNote(m.id), /近期可用性待核实/);
    else
      assert.match(stabilityNote(m.id), /失败.*稳定性待确认/);
    assert.ok(!m.unavailable);
  }
  assert.equal(EVA_IMAGE_PUBLIC.length, 27);
  const initial = EVA_IMAGE_PUBLIC.find(m => m.available);
  assert.equal(initial.id, "eva-img-seedream-5.0-pro");
  assert.equal(initial.creditsPerImage, 0.3);
  for (const m of EVA_IMAGE_PUBLIC)
    assert.equal(stabilityNote(m.id).includes("稳定性待确认"), m.id.includes("seedream"));
  assert.equal(stabilityNote("eva-muse-video-2"), "");
});
