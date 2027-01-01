import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const { EVA_IMAGE_CATALOG, EVA_LLM_CATALOG } = await import("../src/lib/eva-llm-catalog.ts");
const { EVA_CATALOG, EVA_REQUEST_CATALOG } = await import("../src/lib/eva.ts");
const rows = readFileSync("docs/review-language-0102.md", "utf8").trim().split("\n").filter(s => s.startsWith("|")).slice(2).map(s => s.split("|").slice(1,-1));
const accepted = {};
test("语言差集闭合，待确认项未进入任何目录", () => {
  assert.equal(new Set(rows.map(r => r[0])).size, 15);
  assert.equal(rows.length, 15);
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
      assert.ok(EVA_LLM_CATALOG.includes(hits[0]));
      assert.equal(hits[0].id, accepted[id]);
    }
  }
});
test("语言逐档积分与未定价隔离", () => {
  for (const [id,,,, cost, sale] of rows) {
    if (cost === "待复核") {
      assert.equal(sale, cost);
      assert.ok(!(id in accepted));
    } else {
      assert.deepEqual(sale.split("/").map(Number), cost.split("/").map(n => Number((Number(n)*18).toFixed(6))), id);
    }
  }
});
