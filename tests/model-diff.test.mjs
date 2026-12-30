// MODEL-DIFF-02 simulated regressions (mock supplier data, zero cost).
import test from "node:test";
import assert from "node:assert/strict";
import { diffModels, indexCatalog } from "../scripts/model-diff.mjs";

const base = (id, extra = {}) => ({
  id, group: "default", ratio: 1, interface_type: "chat",
  billing_expr: "input * 1 + output * 2",
  billing_usage_schema: { input_tokens: "int", output_tokens: "int" },
  price: 1, ...extra,
});

test("1: total stays 207 but 7 added and 7 removed", () => {
  const prev = Array.from({ length: 207 }, (_, i) => base(`model-${i}`));
  const curr = [...prev.slice(7), ...Array.from({ length: 7 }, (_, i) => base(`new-${i}`))];
  const r = diffModels(prev, curr);
  assert.equal(r.summary.previous_total, 207);
  assert.equal(r.summary.current_total, 207);
  assert.equal(r.summary.added_ids, 7);
  assert.equal(r.summary.removed_ids, 7);
  assert.equal(r.auto_apply, false);
});

test("2: same ID gains a billing variant; no variant overwritten", () => {
  const prev = [base("m1")];
  const curr = [base("m1"), base("m1", { group: "premium", ratio: 2, billing_expr: "input * 2" })];
  assert.equal(indexCatalog(curr).get("m1").length, 2);
  const r = diffModels(prev, curr);
  assert.equal(r.added_models.length, 0);
  assert.equal(r.added_variants.length, 1);
  assert.equal(r.added_variants[0].variant.group, "premium");
  assert.equal(r.removed_variants.length, 0);
});

test("3: catalog present but group permission disappeared", () => {
  const prev = [base("m1", { group: "vip" })];
  const curr = [base("m1", { group: "vip" })];
  const r = diffModels(prev, curr, [], { allowedGroups: ["default"] });
  assert.equal(r.group_permission_lost.length, 1);
  assert.equal(r.group_permission_lost[0].id, "m1");
  assert.equal(r.added_models.length + r.removed_models.length, 0);
});

test("4: paused model reappears upstream; report only, not auto-enabled", () => {
  const prev = [base("other")];
  const curr = [base("other"), base("m-paused")];
  const r = diffModels(prev, curr, [{ id: "m-paused", status: "paused" }]);
  assert.equal(r.reappeared_paused.length, 1);
  assert.equal(r.reappeared_paused[0].action, "report_only_do_not_auto_enable");
  assert.equal(r.auto_apply, false);
});

test("5: price unchanged but input billing field added", () => {
  const prev = [base("m1")];
  const curr = [base("m1", {
    billing_usage_schema: { input_tokens: "int", output_tokens: "int", cached_input_tokens: "int" },
  })];
  const r = diffModels(prev, curr);
  assert.equal(r.billing_field_added.length, 1);
  assert.deepEqual(r.billing_field_added[0].fields, ["cached_input_tokens"]);
  assert.equal(r.billing_field_added[0].price_unchanged, true);
  assert.ok(r.changed[0].fields.billing_usage_schema);
  assert.equal(r.changed[0].fields.price, undefined);
});
