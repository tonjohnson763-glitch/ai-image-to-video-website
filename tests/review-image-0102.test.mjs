import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const { EVA_IMAGE_CATALOG, EVA_LLM_CATALOG } = await import("../src/lib/eva-llm-catalog.ts");
const { EVA_CATALOG, EVA_REQUEST_CATALOG } = await import("../src/lib/eva.ts");
const rows = readFileSync("docs/review-image-0102.md", "utf8").trim().split("\n").filter(s => s.startsWith("|")).slice(2).map(s => s.split("|").slice(1,-1));
const accepted = {
  "soul-2-standard": "eva-img-soul-2-hd"
};
test("图片差集闭合，待确认项未进入任何目录", () => {
  assert.equal(new Set(rows.map(r => r[0])).size, 7);
  assert.equal(rows.length, 7);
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
      assert.ok(EVA_IMAGE_CATALOG.includes(hits[0]));
      assert.equal(hits[0].id, accepted[id]);
    }
  }
});
test("图片逐档积分与未定价隔离", () => {
  for (const [id,,,, cost, sale] of rows) {
    if (cost === "待复核") {
      assert.equal(sale, cost);
      assert.ok(!(id in accepted));
    } else {
      assert.deepEqual(sale.split("/").map(Number), cost.split("/").map(n => Number((Number(n)*18).toFixed(6))), id);
    }
  }
});

test("Soul 单张固定报价与提交保护", async () => {
  const image = await import("../src/lib/eva-llm.ts");
  const id = image.evaImageModel("img-soul-2-hd").id;
  assert.equal(image.evaImageQuoteCredits(id), 0.2);
  assert.equal(image.evaImagePublicModels().find(m => m.id === id).enabled, false);
  assert.equal(image.evaImageSpecVerified(id, "1:1"), false);
  assert.deepEqual(image.evaImageBody("soul-2-standard", "p", "1:1"),
    { model:"soul-2-standard", prompt:"p", n:1, resolution:"720p", aspect_ratio:"1:1" });
});
