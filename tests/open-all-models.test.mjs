import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("0027 seeds all 161 models enabled, budgets retained", () => {
  const sql = readFileSync(new URL("../migrations/0027_open_all_models.sql", import.meta.url), "utf8");
  assert.equal((sql.match(/\('eva-/g) || []).length, 161);
  assert.match(sql, /UPDATE eva_test_limits SET enabled=1/);
  assert.doesNotMatch(sql, /SET budget_fen=|SET max_requests=/);
  assert.match(sql, /resolution IS NULL OR resolution=NEW\.resolution/);
});
