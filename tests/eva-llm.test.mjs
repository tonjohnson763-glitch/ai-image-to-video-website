import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const catalog = fs.readFileSync(new URL("../src/lib/eva-llm-catalog.ts", import.meta.url), "utf8");
const lib = fs.readFileSync(new URL("../src/lib/eva-llm.ts", import.meta.url), "utf8");
test("EVA LLM 44 + image 28 catalog", () => {
  assert.equal((catalog.match(/eva-llm-/g) || []).length, 44);
  assert.equal((catalog.match(/eva-img-/g) || []).length, 28);
});
test("switches off by default, separate keys, sale 1.8", () => {
  assert.match(lib, /EVA_LLM_ENABLED === "true"/);
  assert.match(lib, /EVA_IMAGE_ENABLED === "true"/);
  assert.match(lib, /EVA_LLM_API_KEY/);
  assert.match(lib, /EVA_IMAGE_API_KEY/);
  assert.match(lib, /llm\.eveapis\.com/);
  assert.match(lib, /1\.8/);
});
