import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const { MODEL_LIMITS, modelLimit } = await import("../src/lib/model-limits.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ids = (src, re) => [...src.matchAll(re)].map((m) => m[1]);

test("184个模型全部有限制说明", () => {
  const video = [
    ...ids(read("src/lib/eva-catalog.ts"), /"id":\s*"([^"]+)"/g),
    ...ids(read("src/lib/eva-request-catalog.ts"), /"id":\s*"([^"]+)"/g),
    ...ids(read("src/lib/eva-token-catalog.ts"), /id: "([^"]+)"/g),
  ];
  const pub = ids(read("src/lib/eva-public-catalog.ts"), /\{id:"([^"]+)"/g);
  assert.equal(video.length, 113);
  assert.equal(pub.length, 71);
  for (const id of [...video, ...pub]) assert.ok(modelLimit(id).length > 0, id);
  assert.equal(Object.keys(MODEL_LIMITS).length, 184);
});
test("已知上限标注正确", () => {
  assert.match(modelLimit("eva-img-midjourney-v9"), /提示词≤1024字/);
  assert.match(modelLimit("eva-seedance-2-6-second-line-v"), /模型上限15000/);
  assert.match(modelLimit("eva-seedance-2-6-second-line-v"), /4-30秒/);
});
test("三页展示选中模型限制", () => {
  assert.match(read("src/app/page.tsx"), /limitText\(selectedModel/);
  assert.match(read("src/app/language/page.tsx"), /模型限制：\{model\.limit\}/);
  assert.match(read("src/app/image/page.tsx"), /模型限制：/);
  assert.match(read("src/app/image/page.tsx"), /selectedModel\?\.limit/);
});
