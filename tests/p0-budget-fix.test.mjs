import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const generate = read("src/app/api/image/generate/route.ts");
const upscale = read("src/app/api/image/upscale/route.ts");
const migration = read("migrations/0029_p0_budget_fix.sql");

test("P0-01 legacy MJ generate never calls the real supplier", () => {
  assert.doesNotMatch(generate, /createMjGenerate\(/);
  assert.doesNotMatch(generate, /isMjConfigured\(|process\.env\.MJ_ENABLED/);
  assert.match(generate, /mode: "mock"/);
  assert.match(generate, /demoImages\(prompt, aspect\)/);
});

test("P0-01 legacy MJ upscale is hard-disabled with 410", () => {
  assert.doesNotMatch(upscale, /createMjUpscale\(/);
  assert.match(upscale, /status: 410/);
  assert.match(upscale, /legacy_upscale_disabled/);
});

test("P0-02 unknown tasks do not occupy video concurrency", () => {
  assert.match(migration, /DROP TRIGGER IF EXISTS reserve;/);
  assert.match(migration, /CREATE TRIGGER reserve AFTER INSERT ON wan_jobs/);
  const counts = migration.match(/state NOT IN \('failed','completed','unknown'\)/g) ?? [];
  assert.equal(counts.length, 3);
  assert.doesNotMatch(migration, /state NOT IN \('failed','completed'\)/);
  // Rest of the 0027 reserve logic is preserved.
  assert.match(migration, /RAISE\(ABORT,'concurrency'\)/);
  assert.match(migration, /INSERT INTO credit_ledger\(user_id,ref,kind,amount\)/);
});

test("budget expansion is raise-only via MAX", () => {
  assert.match(migration, /UPDATE eva_budget SET budget_fen=MAX\(budget_fen,100000\),\s*\n max_requests=MAX\(max_requests,500\)/);
  assert.match(migration, /MAX\(budget_fen,60000\)[\s\S]*?business='video'/);
  assert.match(migration, /MAX\(budget_fen,30000\)[\s\S]*?business='image'/);
  assert.match(migration, /MAX\(budget_fen,10000\)[\s\S]*?business='llm'/);
});
