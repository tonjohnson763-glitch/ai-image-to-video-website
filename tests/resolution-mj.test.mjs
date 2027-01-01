import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const models = read("../src/lib/models.ts");
const home = read("../src/app/page.tsx");
const canvas = read("../src/app/canvas/page.tsx");
const image = read("../src/app/image/page.tsx");

test("清晰度按键: 480/720/1080/2K/4K, unsupported greyed, tier switch", () => {
  assert.match(models, /RESOLUTION_TIERS = \["480P", "720P", "1080P", "2K", "4K"\]/);
  assert.match(models, /"720P":"xpivot-seedance25-720","1080P":"xpivot-seedance25-1080","2K":"xpivot-seedance25-2k","4K":"xpivot-seedance25-4k"/);
  assert.match(home, /resolutionOptions\(catalog, modelId, duration\)/);
  assert.match(home, /disabled=\{!o\.enabled\}/);
  assert.match(canvas, /resolutionOptions\(catalog, node\.data\.model/);
  assert.match(canvas, /form\.append\("resolution"/);
  assert.match(canvas, /form\.append\("expectedCredits"/);
  assert.match(canvas, /Idempotency-Key/);
});

test("动态报价: EVA by resolution+duration single ceil, home actual quote", () => {
  assert.match(models, /creditsPerSecondByResolution/);
  assert.match(models, /Math\.max\(0\.1, Math\.ceil\(perSec\*duration\*10/);
  assert.match(home, /quote\(modelId, duration, resolution\)/);
  assert.doesNotMatch(home, /quote\(modelId, 5\)/);
});

test("MJ 两项取消: image page + canvas + catalog", () => {
  for (const src of [image, canvas]) {
    assert.doesNotMatch(src, /MJ V8\.2|mj-relax|mj-fast|Relax/);
  }
  assert.match(models, /IMAGE_MODELS: ImageModel\[\] = \[\]/);
  assert.match(image, /生图模型 · \{imageModels\.length\} 个/);
});
