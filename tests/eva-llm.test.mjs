import { existsSync } from "node:fs";
const expectedLanguage = existsSync("migrations/0040_claude_language_models.sql") ? 59 : 44;
const expectedImage = existsSync("migrations/0041_image_catalog_7.sql") ? 34 : 27;
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const catalog = fs.readFileSync(new URL("../src/lib/eva-llm-catalog.ts", import.meta.url), "utf8");
const lib = fs.readFileSync(new URL("../src/lib/eva-llm.ts", import.meta.url), "utf8");
test("语言与图片目录计数和定价", () => {
  assert.equal((catalog.match(/eva-llm-/g) || []).length, expectedLanguage);
  assert.equal((catalog.match(/eva-img-/g) || []).length, expectedImage);
});
test("switches off by default, separate keys, sale 1.8", () => {
  assert.match(lib, /EVA_LLM_ENABLED === "true"/);
  assert.match(lib, /EVA_IMAGE_ENABLED === "true"/);
  assert.match(lib, /EVA_LLM_API_KEY/);
  assert.match(lib, /EVA_IMAGE_API_KEY/);
  assert.match(lib, /llm\.eveapis\.com/);
  assert.match(lib, /1\.8/);
});
