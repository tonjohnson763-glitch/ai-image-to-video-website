import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./xpivot", "./provider-router"].includes(name) ? name + ".ts" : name, ctx);
}});
const xp = await import("../src/lib/xpivot.ts");
const { routeModel } = await import("../src/lib/provider-router.ts");

function db() {
  const d = new DatabaseSync(":memory:");
  for (const f of ["0001_init","0002_auth","0007_auth_security","0008_credits","0009_paid_safety","0010_delivery","0011_xpivot","0012_xpivot_health","0013_xpivot_models","0014_seedance25_per_request"])
    d.exec(readFileSync("migrations/" + f + ".sql", "utf8"));
  return d;
}

test("2.5 routes: per-request credits/resolution, unknown rejected", () => {
  assert.deepEqual(routeModel("xpivot-seedance25-480"), {
    modelId: "xpivot-seedance25-480", provider: "xpivot",
    priceModel: "xpivot-seedance25-480", resolution: "480P", duration: 5, credits: 450 });
  assert.equal(routeModel("xpivot-seedance25-720").credits, 900);
  assert.equal(routeModel("xpivot-seedance25-720").resolution, "720P");
  assert.equal(routeModel("seedance-2.5"), null);
  assert.equal(xp.xpivotUpstreamModel("xpivot-seedance25-720"), "seedance-2.5-720p");
  assert.throws(() => xp.xpivotUpstreamModel("nope"), /unknown/);
});

test("2.5 closed by default: switches off, budget 0, rows disabled", () => {
  for (const k of ["XPIVOT25_ENABLED","XPIVOT25_ADMISSION","XPIVOT25_BUDGET_FEN","XPIVOT_MOCK"])
    delete process.env[k];
  assert.equal(xp.xpivot25BudgetFen(), 0);
  assert.equal(xp.xpivot25RealEnabled(), false);
  assert.equal(xp.xpivotUnavailable("xpivot-seedance25-480"), "XPIVOT25_DISABLED");
  const d = db();
  const rows = d.prepare("SELECT model,enabled,billing_type,unit_cost_minor FROM model_prices WHERE model LIKE 'xpivot-seedance25%' ORDER BY model").all();
  assert.deepEqual(rows.map(r => [r.model, r.enabled, r.billing_type, r.unit_cost_minor]),
    [["xpivot-seedance25-480",0,"per_request",250],["xpivot-seedance25-720",0,"per_request",500]]);
  assert.equal(d.prepare("SELECT count(*) n FROM wan_quotes WHERE model LIKE 'xpivot-seedance25%'").get().n, 0);
  d.close();
});

test("2.5 quote math: per-request not per-second, reserve +20%", () => {
  const d = db();
  d.exec("UPDATE model_prices SET enabled=1 WHERE model LIKE 'xpivot-seedance25%'");
  const q = d.prepare("SELECT model,credits,estimated_model_cost_fen,estimated_cost_fen FROM wan_quotes WHERE model LIKE 'xpivot-seedance25%' ORDER BY model").all();
  assert.deepEqual(q.map(r => [r.credits, r.estimated_model_cost_fen, r.estimated_cost_fen]),
    [[450,1875,2250],[900,3750,4500]]);
  d.close();
});

test("2.5 mock submit validates spec, no real call", async () => {
  process.env.NODE_ENV = "test"; process.env.XPIVOT_MOCK = "1";
  const id = await xp.mockXpivotAdapter.submit({ imageBase64: "AA==", imageMime: "image/png",
    prompt: "t", resolution: "720P", duration: 5, priceModel: "xpivot-seedance25-720" });
  assert.match(id, /^mock-xpivot-/);
  await assert.rejects(xp.mockXpivotAdapter.submit({ imageBase64: "AA==", imageMime: "image/png",
    prompt: "t", resolution: "480P", duration: 5, priceModel: "xpivot-seedance25-720" }), /invalid spec/);
  await assert.rejects(xp.mockXpivotAdapter.submit({ imageBase64: "AA==", imageMime: "image/png",
    prompt: "t", resolution: "480P", duration: 5, priceModel: "unknown" }), /unknown/);
  delete process.env.XPIVOT_MOCK;
});
