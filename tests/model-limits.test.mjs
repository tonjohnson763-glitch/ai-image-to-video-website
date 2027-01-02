import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
const { MODEL_LIMITS, modelLimit } = await import("../src/lib/model-limits.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ids = (src, re) => [...src.matchAll(re)].map((m) => m[1]);

test("目录模型全部有限制说明", () => {
  const has = name => existsSync(new URL(`../migrations/${name}.sql`, import.meta.url));
  const token = has("0042_video_catalog_23");
  const video = [
    ...(token ? ids(read("src/lib/eva-token-catalog.ts"), /id: "([^"]+)"/g) : []),
    ...ids(read("src/lib/eva-catalog.ts"), /"id":\s*"([^"]+)"/g),
    ...ids(read("src/lib/eva-request-catalog.ts"), /"id":\s*"([^"]+)"/g),
  ];
  const pub = ids(read("src/lib/eva-public-catalog.ts"), /\{id:"([^"]+)"/g);
  assert.equal(video.length, token ? 113 : 90);
  assert.equal(pub.length, 71 + (has("0040_claude_language_models") ? 15 : 0) + (has("0041_image_catalog_7") ? 7 : 0));
  assert.equal(new Set([...video, ...pub]).size, video.length + pub.length);
  for (const id of [...video, ...pub]) assert.ok(modelLimit(id).length > 0, id);
  assert.equal(Object.keys(MODEL_LIMITS).length, video.length + pub.length);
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
