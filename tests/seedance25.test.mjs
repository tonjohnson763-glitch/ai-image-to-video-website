import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./xpivot", "./provider-router", "./bailian", "./paid", "./eva", "./eva-catalog", "./eva-request-catalog", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const xp = await import("../src/lib/xpivot.ts");
const { routeModel } = await import("../src/lib/provider-router.ts");

function db() {
  const d = new DatabaseSync(":memory:");
  for (const f of ["0001_init","0002_auth","0007_auth_security","0008_credits","0009_paid_safety","0010_delivery","0011_xpivot","0012_xpivot_health","0013_xpivot_models","0014_seedance25_per_request","0015_seedance25_720_price","0016_redeem90_cny","0017_seedance25_tiers","0018_seedance25_duration_aspect","0030_wan_prompt"])
    d.exec(readFileSync("migrations/" + f + ".sql", "utf8"));
  return d;
}

test("2.5 routes: per-request credits/resolution, unknown rejected", () => {
  assert.deepEqual(routeModel("xpivot-seedance25-480"), {
    modelId: "xpivot-seedance25-480", provider: "xpivot",
    priceModel: "xpivot-seedance25-480", resolution: "480P", duration: 5, credits: 450 });
  assert.equal(routeModel("xpivot-seedance25-720").credits, 90);
  assert.equal(routeModel("xpivot-seedance25-720").resolution, "720P");
  assert.deepEqual([routeModel("xpivot-seedance25-1080").credits,routeModel("xpivot-seedance25-1080").resolution],[126,"1080P"]);
  assert.deepEqual([routeModel("xpivot-seedance25-2k").credits,routeModel("xpivot-seedance25-2k").resolution],[144,"2K"]);
  assert.deepEqual([routeModel("xpivot-seedance25-4k").credits,routeModel("xpivot-seedance25-4k").resolution],[180,"4K"]);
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
    [["xpivot-seedance25-1080",0,"per_request",700],["xpivot-seedance25-2k",0,"per_request",800],["xpivot-seedance25-480",0,"per_request",250],["xpivot-seedance25-4k",0,"per_request",1000],["xpivot-seedance25-720",0,"per_request",500]]);
  assert.equal(d.prepare("SELECT count(*) n FROM wan_quotes WHERE model LIKE 'xpivot-seedance25%'").get().n, 0);
  const r720 = d.prepare("SELECT credits,fx_rate_bps,price_version FROM model_prices WHERE model='xpivot-seedance25-720'").get();
  assert.deepEqual([r720.credits, r720.fx_rate_bps, r720.price_version], [90, 10000, 2]);
  const round = d.prepare("SELECT max_requests,consumed FROM xpivot25_round WHERE id=1").get();
  assert.deepEqual([round.max_requests, round.consumed], [0, 0]);
  d.close();
});

test("2.5 quote math: per-request not per-second, reserve +20%", () => {
  const d = db();
  d.exec("UPDATE model_prices SET enabled=1 WHERE model LIKE 'xpivot-seedance25%'");
  const q = d.prepare("SELECT model,credits,estimated_model_cost_fen,estimated_cost_fen FROM wan_quotes WHERE model LIKE 'xpivot-seedance25%' ORDER BY model").all();
  assert.deepEqual(q.map(r => [r.credits, r.estimated_model_cost_fen, r.estimated_cost_fen]),
    [[126,700,840],[144,800,960],[450,1875,2250],[180,1000,1200],[90,500,600]]);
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

const { order } = await import("../src/lib/paid.ts");
function envFor(d) {
  const files = new Map();
  return { DB: { prepare(sql) { const s = d.prepare(sql); return {
      bind: (...a) => ({ all: async () => ({ results: s.all(...a) }),
        first: async () => s.get(...a), run: async () => s.run(...a) }),
      all: async () => ({ results: s.all() }), first: async () => s.get(), run: async () => s.run() }; } },
    VIDEOS: { put: async (k, v) => files.set(k, v), get: async () => null, delete: async () => {} },
    WAN_QUEUE: { send: async () => {} } };
}
const inp = (resolution) => ({ imageBase64: "AA==", imageMime: "image/png", prompt: "t", resolution, duration: 5 });

test("2.5 independent token: 2.0 key never enables 2.5", () => {
  for (const k of ["XPIVOT_ENABLED","XPIVOT_ADMISSION","XPIVOT_API_KEY","XPIVOT25_ENABLED","XPIVOT25_ADMISSION","XPIVOT25_API_KEY","XPIVOT25_BUDGET_FEN","XPIVOT25_MAX_REQUESTS","XPIVOT_MOCK"])
    delete process.env[k];
  process.env.XPIVOT_ENABLED = "true"; process.env.XPIVOT_ADMISSION = "open";
  process.env.XPIVOT_API_KEY = "k20"; process.env.XPIVOT25_ENABLED = "true";
  process.env.XPIVOT25_ADMISSION = "open"; process.env.XPIVOT25_BUDGET_FEN = "600";
  assert.equal(xp.xpivot25MaxRequests(), 0); // zero by default (0015)
  assert.equal(xp.xpivot25RealEnabled(), false); // no independent token
  process.env.XPIVOT25_API_KEY = "k25";
  assert.equal(xp.xpivot25RealEnabled(), false); // still 0 requests
  process.env.XPIVOT25_MAX_REQUESTS = "1";
  assert.equal(xp.xpivot25RealEnabled(), true);
});

test("2.5 720 cumulative budget + one-per-round + snapshot (0015 price)", async () => {
  const d = db();
  d.exec(`UPDATE model_prices SET enabled=1 WHERE model='xpivot-seedance25-720';
    UPDATE xpivot25_round SET max_requests=1;
    INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a','','','','yes',5000)`);
  assert.equal(d.prepare("SELECT max_requests n FROM xpivot25_round WHERE id=1").get().n, 1);
  const env = envFor(d);
  delete process.env.XPIVOT_MOCK;
  process.env.XPIVOT25_BUDGET_FEN = "600"; process.env.XPIVOT25_MAX_REQUESTS = "1";
  const j = await order(env, "a", "key-25-0000000001", inp("720P"), 90,
    { provider: "xpivot", priceModel: "xpivot-seedance25-720" });
  assert.equal(j.billing_type, "per_request");
  assert.equal(j.billing_currency, "CNY");
  assert.equal(j.unit_cost_minor, 500);
  assert.equal(j.fx_rate_bps, 10000);
  assert.equal(j.reserved_cost_fen, 600);
  assert.equal(j.upstream_model_id, "seedance-2.5-720p");
  d.exec("UPDATE wan_jobs SET state='failed',reason='not_submitted'");
  // Sequential second order must not bypass cumulative/one-per-round.
  await assert.rejects(order(env, "a", "key-25-0000000002", inp("720P"), 90,
    { provider: "xpivot", priceModel: "xpivot-seedance25-720" }), /budget/);
  // Persistent round: raising env caps does NOT restore the slot.
  process.env.XPIVOT25_BUDGET_FEN = "6000"; process.env.XPIVOT25_MAX_REQUESTS = "2";
  await assert.rejects(order(env, "a", "key-25-0000000003", inp("720P"), 90,
    { provider: "xpivot", priceModel: "xpivot-seedance25-720" }), /budget/);
  assert.equal(d.prepare("SELECT consumed n FROM xpivot25_round WHERE id=1").get().n, 1);
  // 2.5 cumulative cap 600: even after a deliberate round reset, the
  // failed 600 fen still counts today (600+600 > 600 cap).
  d.exec("UPDATE xpivot25_round SET consumed=0");
  await assert.rejects(order(env, "a", "key-25-0000000004", inp("720P"), 90,
    { provider: "xpivot", priceModel: "xpivot-seedance25-720" }), /budget/);
  // Next day + new round: order succeeds, snapshot frozen at order time.
  d.exec("DROP TRIGGER lock_snapshot; UPDATE wan_jobs SET day=date('now','+8 hours','-1 day')"); // simulate day rollover
  const j2 = await order(env, "a", "key-25-0000000005", inp("720P"), 90,
    { provider: "xpivot", priceModel: "xpivot-seedance25-720" });
  d.exec("UPDATE model_prices SET unit_cost_minor=999,upstream_model_id='changed' WHERE model='xpivot-seedance25-720'");
  const snap = d.prepare("SELECT unit_cost_minor,upstream_model_id FROM wan_jobs WHERE id=?").get(j2.id);
  assert.equal(snap.unit_cost_minor, 500);
  assert.equal(snap.upstream_model_id, "seedance-2.5-720p");
  // 480P paused (enabled=0, not in official-transfer group): rejected,
  // slot unburned. Cross-spec also rejected.
  d.exec(`UPDATE wan_jobs SET day=date('now','+8 hours','-1 day'),state='failed',reason='not_submitted' WHERE state='queued'; UPDATE wan_jobs SET day=date('now','+8 hours','-1 day');
          UPDATE xpivot25_round SET consumed=0`);
  await assert.rejects(order(env, "a", "key-25-0000000006", inp("480P"), 450,
    { provider: "xpivot", priceModel: "xpivot-seedance25-480" }), /budget|quote|invalid|conflict/);
  assert.equal(d.prepare("SELECT consumed n FROM xpivot25_round WHERE id=1").get().n, 0);
  await assert.rejects(order(env, "a", "key-25-0000000007", inp("480P"), 450,
    { provider: "xpivot", priceModel: "xpivot-seedance25-720" }), /invalid/);
  d.close();
});

test("2.5 switch independent of 2.0; submit uses snapshot upstream id", async () => {
  for (const k of ["XPIVOT_ENABLED","XPIVOT_ADMISSION","XPIVOT_API_KEY","XPIVOT_MOCK"])
    delete process.env[k];
  process.env.XPIVOT25_ENABLED = "true"; process.env.XPIVOT25_ADMISSION = "open";
  process.env.XPIVOT25_API_KEY = "k25"; process.env.XPIVOT25_BUDGET_FEN = "600";
  process.env.XPIVOT25_MAX_REQUESTS = "1";
  assert.equal(xp.xpivotUnavailable("xpivot-seedance25-720"), null); // 2.0 off, 2.5 on
  assert.equal(xp.xpivotUnavailable("xpivot-seedance-mini"), "XPIVOT_DISABLED");
  let body;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { body = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ task_id: "t1" }) }; };
  try {
    const id = await xp.realXpivotAdapter.submit({ imageBase64: "AA==", imageMime: "image/png",
      prompt: "t", resolution: "720P", duration: 5, priceModel: "xpivot-seedance25-720",
      upstreamModelId: "snapshot-model-id" });
    assert.equal(id, "t1");
    assert.equal(body.model, "snapshot-model-id"); // snapshot, not re-derived
  } finally { globalThis.fetch = origFetch; }
});

test("2.5 integration: order -> mock process -> completed + settle", async () => {
  const { processJob } = await import("../src/lib/paid.ts");
  const d = db();
  d.exec(`UPDATE model_prices SET enabled=1 WHERE model='xpivot-seedance25-720'; UPDATE xpivot25_round SET max_requests=1;
    INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('b','b','','','','yes',1000)`);
  const files = new Map();
  const env = { DB: envFor(d).DB,
    VIDEOS: { put: async (k, v) => files.set(k, v),
      get: async (k) => files.has(k) ? { text: async () => files.get(k), body: null } : null,
      delete: async (k) => files.delete(k) },
    WAN_QUEUE: { send: async () => {} } };
  process.env.NODE_ENV = "test"; process.env.XPIVOT_MOCK = "1";
  const j = await order(env, "b", "key-25-int-0000001", inp("720P"), 90,
    { provider: "xpivot", priceModel: "xpivot-seedance25-720" });
  await processJob(env, j.id); // queued -> polling (mock submit, no real call)
  assert.equal(d.prepare("SELECT state FROM wan_jobs WHERE id=?").get(j.id).state, "polling");
  d.exec("UPDATE wan_jobs SET next_poll=0");
  await processJob(env, j.id); // polling -> copying -> completed + settle
  assert.equal(d.prepare("SELECT state FROM wan_jobs WHERE id=?").get(j.id).state, "completed");
  assert.ok(files.has(j.id + ".mp4"));
  const u = d.prepare("SELECT credits,frozen FROM users WHERE id='b'").get();
  assert.deepEqual([u.credits, u.frozen], [910, 0]);
  delete process.env.XPIVOT_MOCK;
  d.close();
});

test("2.5 duration 4-30 + expanded aspects, per-request price unchanged", async () => {
  process.env.NODE_ENV = "test"; process.env.XPIVOT_MOCK = "1";
  for (const [duration, aspect] of [[4, "1:1"], [30, "21:9"], [17, "adaptive"]]) {
    const id = await xp.mockXpivotAdapter.submit({ imageBase64: "AA==", imageMime: "image/png",
      prompt: "t", resolution: "720P", duration, aspect, priceModel: "xpivot-seedance25-720" });
    assert.match(id, /^mock-xpivot-/);
  }
  for (const bad of [{ duration: 3 }, { duration: 31 }, { duration: 5.5 }, { duration: 10, aspect: "2:1" }])
    await assert.rejects(xp.mockXpivotAdapter.submit({ imageBase64: "AA==", imageMime: "image/png",
      prompt: "t", resolution: "720P", aspect: "9:16", priceModel: "xpivot-seedance25-720", ...bad }), /invalid spec/);
  // 2.0 stays fixed 5s.
  await assert.rejects(xp.mockXpivotAdapter.submit({ imageBase64: "AA==", imageMime: "image/png",
    prompt: "t", resolution: "480P", duration: 10, priceModel: "xpivot-seedance-mini" }), /invalid spec/);
  delete process.env.XPIVOT_MOCK;

  const d = db();
  d.exec(`UPDATE model_prices SET enabled=1 WHERE model='xpivot-seedance25-720';
    UPDATE xpivot25_round SET max_requests=1;
    INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a','','','','yes',5000)`);
  process.env.XPIVOT25_BUDGET_FEN = "600"; process.env.XPIVOT25_MAX_REQUESTS = "1";
  const j = await order(envFor(d), "a", "key-25-0000000030",
    { imageBase64: "AA==", imageMime: "image/png", prompt: "t", resolution: "720P", duration: 30, aspect: "3:4" },
    90, { provider: "xpivot", priceModel: "xpivot-seedance25-720" });
  assert.equal(j.credits, 90); // 30s same price as 5s
  assert.equal(j.duration, 30);
  assert.equal(j.aspect, "3:4");
  assert.equal(j.reserved_cost_fen, 600);
  d.close();
});
