import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const catalog = readFileSync("src/lib/eva-llm-catalog.ts", "utf8");
const pub = readFileSync("src/lib/eva-public-catalog.ts", "utf8");
const llm = readFileSync("src/lib/eva-llm.ts", "utf8");
const chat = readFileSync("src/app/api/eva-assistant/chat/route.ts", "utf8");

test("EVA recheck: all 39 language + 27 image prices known", () => {
  assert.equal((catalog.match(/eva-llm-/g) || []).length, 39);
  assert.equal((catalog.match(/eva-img-/g) || []).length, 27);
  assert.doesNotMatch(catalog, /价格待核实|yuanPerImage:null/);
  assert.doesNotMatch(pub, /priceKnown:false/);
  // Spot checks vs EVA pricing page 2026-12-28
  assert.match(catalog, /gpt-6\.3-astra.*inputYuanPerM:1\.68,outputYuanPerM:8\.4/);
  assert.match(catalog, /gpt-6\.2-astra-ultrafast.*inputYuanPerM:2\.24,outputYuanPerM:11\.2/);
  assert.match(catalog, /gemini-3\.1-pro-preview-per-call.*yuanPerCall:0\.08/);
  assert.match(catalog, /midjourney-v9.*yuanPerImage:0\.45/);
  assert.match(pub, /gpt-6\.3-astra.*inputCreditsPerM:30\.3,outputCreditsPerM:151\.2/);
});

test("single-charge minimum 0.1 credit, ceil to 0.1", () => {
  assert.match(llm, /Math\.max\(0\.1, Math\.ceil\(costYuan \* EVA_SALE_MULTIPLIER \* 100/);
  assert.match(chat, /saleCredits\(def\.yuanPerCall\)/);
  assert.match(chat, /evaLlmPriceKnown\(def\)/);
});
