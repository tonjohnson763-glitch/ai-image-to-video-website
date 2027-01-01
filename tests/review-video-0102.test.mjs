import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const { EVA_IMAGE_CATALOG, EVA_LLM_CATALOG } = await import("../src/lib/eva-llm-catalog.ts");
const { EVA_CATALOG, EVA_REQUEST_CATALOG } = await import("../src/lib/eva.ts");
const rows = readFileSync("docs/review-video-0102.md", "utf8").trim().split("\n").filter(s => s.startsWith("|")).slice(2).map(s => s.split("|").slice(1,-1));
const accepted = {
  "kling-4.5-preview-J": "eva-kling-45-preview-02",
  "seedance-2-5-request-line-b": "eva-req-seedance-25-regular-02",
  "seedance-2-6-request-line-a": "eva-req-seedance-26-regular-01"
};
test("视频差集闭合，待确认项未进入任何目录", () => {
  assert.equal(new Set(rows.map(r => r[0])).size, 23);
  assert.equal(rows.length, 23);
  const video = [...EVA_CATALOG, ...EVA_REQUEST_CATALOG];
  const all = [...video, ...EVA_LLM_CATALOG, ...EVA_IMAGE_CATALOG];
  const audio = readFileSync("src/lib/eva-audio.ts", "utf8");
  assert.match(audio, /EVA_AUDIO_UPSTREAM = "seed-audio-1.5"/);
  for (const [id,,,,,, result] of rows) {
    const hits = all.filter(m => m.upstream === id);
    assert.equal(hits.length, Number(id in accepted), id);
    assert.equal(result.startsWith("接入"), id in accepted);
    assert.ok(!audio.includes('"'+id+'"'));
    if (hits.length) {
      assert.ok(video.includes(hits[0]));
      assert.equal(hits[0].id, accepted[id]);
    }
  }
});
test("视频逐档积分与未定价隔离", () => {
  for (const [id,,,, cost, sale] of rows) {
    if (cost === "待复核") {
      assert.equal(sale, cost);
      assert.ok(!(id in accepted));
    } else {
      assert.deepEqual(sale.split("/").map(Number), cost.split("/").map(n => Number((Number(n)*18).toFixed(6))), id);
    }
  }
});

test("视频按秒及按次报价、公开 ID 与提交保护", async () => {
  const eva = await import("../src/lib/eva.ts");
  const { videoCredits } = await import("../src/lib/models.ts");
  const { publicModelId, internalModelCandidates } = await import("../src/lib/public-model.ts");
  for (const [upstream,id] of Object.entries(accepted)) {
    const pub = publicModelId(id);
    assert.ok(internalModelCandidates(pub).includes(id));
    assert.ok(!pub.includes(upstream));
    assert.equal(eva.evaVideoVerified(id), false);
    assert.equal(eva.evaVideoSpecVerified(id, id.startsWith("eva-req") ? "720P" : "480P", 5, "9:16"), false);
    if (id.startsWith("eva-req")) assert.equal(videoCredits(id, 5, "720P"), 86.4);
    else {
      assert.equal(videoCredits(id, 5, "480P"), 14.4);
      assert.equal(videoCredits(id, 5, "1080P"), 48.6);
    }
  }
});
