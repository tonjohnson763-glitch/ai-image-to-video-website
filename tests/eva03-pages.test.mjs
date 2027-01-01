import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const pub = read("../src/lib/eva-public-catalog.ts");
const home = read("../src/app/page.tsx");
const image = read("../src/app/image/page.tsx");
const language = read("../src/app/language/page.tsx");
const nav = read("../src/components/Nav.tsx");
const mode = read("../src/app/api/mode/route.ts");
const lib = read("../src/lib/eva-llm.ts");
const models = read("../src/lib/models.ts");

test("EVA-03 public catalog: 44 llm + 28 image, sale credits only", () => {
  assert.equal((pub.match(/eva-llm-/g) || []).length, 44);
  assert.equal((pub.match(/eva-img-/g) || []).length, 28);
  assert.doesNotMatch(pub, /yuan|priceText|YuanPer/);
  for (const m of pub.matchAll(/creditsPerImage:([0-9.]+|null)/g))
    if (m[1] !== "null") assert.ok(Number(m[1]) >= 0.1);
});

test("EVA-03 pages: image integrates EVA, language page exists, home cleaned", () => {
  assert.match(image, /imageModels/);
  assert.match(image, /生图模型 · \{imageModels\.length\} 个/);
  assert.match(language, /llmModels/);
  assert.match(language, /提示词优化/);
  assert.match(language, /发送到图片页/);
  assert.doesNotMatch(home, /语言助手项目（EVA/);
  assert.doesNotMatch(home, /EVA 生图项目（27 个）/);
  assert.match(nav, /\/language/);
  assert.match(nav, /我的作品/);
});

test("EVA-03 P0: 0.1-min credits, no purchase/margin/secret exposure", () => {
  assert.match(lib, /saleCredits\(m\.yuanPerImage\)/);
  assert.doesNotMatch(models, /credits:0\./);
  assert.doesNotMatch(mode, /KeyConfigured/);
  assert.match(mode, /evaLlmPublicModels\(\)/);
  assert.match(mode, /evaImagePublicModels\(\)/);
  for (const src of [home, image, language])
    assert.doesNotMatch(src, /进货|priceText|已接密钥|API_KEY/);
});
