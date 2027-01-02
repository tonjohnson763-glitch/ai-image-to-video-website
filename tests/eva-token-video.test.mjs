import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const eva = await import("../src/lib/eva.ts");
const models = await import("../src/lib/models.ts");

test("token目录: 11条官转, 费率与billing_expr系数x7.3一致", () => {
  assert.equal(eva.EVA_TOKEN_CATALOG.length, 11);
  const m = eva.evaTokenModel("eva-token-doubao-seedance-2-0-260128");
  assert.deepEqual(m.tokenRates["720P"], { noRef: 36.8, withRef: 22.4 });
  assert.deepEqual(m.tokenRates["4K"], { noRef: 20.8, withRef: 12.8 });
  const sea = eva.evaTokenModel("seedance-2-5-token-720p-1080p");
  assert.deepEqual(sea.tokenRates["720P"], { noRef: 39.67, withRef: 23.8 });
  assert.equal(models.EVA_TOKEN_MODELS.length, 11);
  assert.ok(models.EVA_TOKEN_MODELS.every((x) => x.billing === "token" && /按Token计费（预估）/.test(x.desc)));
  assert.equal(models.billingModeOf("eva-token-doubao-seedance-2-0-260128"), "second");
});

test("token报价: 预估tokens x 无参考费率 x1.8, 预冻结x1.2向上取0.1", () => {
  const m = eva.evaTokenModel("eva-token-doubao-seedance-2-0-260128");
  const q = eva.evaTokenQuote(m, "720P", 5);
  assert.equal(q.estimatedTokens, 108000); // 21600/s x 5
  assert.equal(q.credits, 71.6); // 108000x36.8/1e6=¥3.9744 x18=71.5392 -> 71.6
  assert.equal(q.freezeCredits, 86); // 71.6x1.2=85.92 -> 86.0
  // 前端预估价与服务端报价一致
  assert.equal(models.videoCredits(m.id, 5, "720P"), 71.6);
  assert.equal(eva.evaTokenQuote(m, "2K", 5), null);
  assert.equal(eva.evaTokenSpecOk(m.id, "720P", 16, "9:16"), false);
  assert.equal(eva.evaTokenSpecOk(m.id, "4K", 15, "adaptive"), true);
});

test("token结算: usage实际退差/封顶预冻结/无usage按预估", () => {
  const m = eva.evaTokenModel("eva-token-doubao-seedance-2-0-260128");
  const less = eva.evaTokenSettle(m, "720P", 5, 54000);
  assert.equal(less.billedCredits, 35.8); assert.equal(less.estimated, false);
  const more = eva.evaTokenSettle(m, "720P", 5, 999999);
  assert.equal(more.billedCredits, 86); // 封顶预冻结
  const none = eva.evaTokenSettle(m, "720P", 5, null);
  assert.equal(none.billedCredits, 71.6); assert.equal(none.estimated, true);
  assert.equal(none.actualTokens, null);
});

test("usage解析与密钥回退", () => {
  assert.equal(eva.extractUsageTokens({ data: { usage: { total_tokens: "123" } } }), 123);
  assert.equal(eva.extractUsageTokens({ result: { usage: { output_tokens: 91 } } }), 91);
  assert.equal(eva.extractUsageTokens({ usage: { total_tokens: 123 } }), 123);
  assert.equal(eva.extractUsageTokens({ data: [{ usage: { tokens: 45 } }] }), 45);
  assert.equal(eva.extractUsageTokens({ status: "completed" }), null);
  delete process.env.EVA_GUANZHUAN_API_KEY; delete process.env.EVA_API_KEY;
  assert.equal(eva.evaTokenKey(), null);
  process.env.EVA_API_KEY = "fallback-key";
  assert.equal(eva.evaTokenKey(), "fallback-key");
  process.env.EVA_GUANZHUAN_API_KEY = "guanzhuan-key";
  assert.equal(eva.evaTokenKey(), "guanzhuan-key");
  delete process.env.EVA_GUANZHUAN_API_KEY; delete process.env.EVA_API_KEY;
});

test("0042: 23条限额行启用 + finish触发器按billed退差, 失败全退", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const f of readdirSync("migrations").filter((x) => x.endsWith(".sql")).sort())
    db.exec(readFileSync("migrations/" + f, "utf8"));
  const seeded = db.prepare(
    "SELECT count(*) n FROM eva_test_limits WHERE business='video' AND enabled=1 AND (model_id LIKE 'eva-token-%' OR model_id IN ('eva-kling-4-5-preview-j','eva-magi-2-5-video','eva-muse-video-2-official','eva-muse-video-2-0','eva-seedance-2-0-fast','eva-seedance-2-0-mini','eva-req-happy-wan-pro','eva-req-magi-2-request','eva-req-magi-2-5-request','eva-req-seedance-2-0-mini-request-line-d','eva-req-seedance-2-5-request-line-b','eva-req-seedance-2-6-request-line-a'))",
  ).get();
  assert.equal(seeded.n, 23);
  db.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a','','','','yes',0);
    INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','initial','grant',500,'seed')`);
  const bal = () => ({ ...db.prepare("SELECT credits,frozen FROM users WHERE id='a'").get() });
  // token job: freeze 86, billed 35.8 -> refund 50.2
  db.prepare(`INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,
    reserved_cost_fen,price_version,provider,model_id,upstream_model_id,billing_type,estimated_tokens)
    VALUES('tok-1','a','key-token-123456','fp','720P',5,86,477,1,'eva','eva-token-doubao-seedance-2-0-260128','doubao-seedance-2-0-260128','per_token',108000)`).run();
  assert.deepEqual(bal(), { credits: 414, frozen: 86 });
  db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='tok-1';
    UPDATE wan_jobs SET state='polling',provider_id='p1' WHERE id='tok-1';
    UPDATE wan_jobs SET state='copying',billed_credits=35.8,actual_tokens=54000,reason='token_usage_settled' WHERE id='tok-1';
    UPDATE wan_jobs SET state='completed' WHERE id='tok-1';`);
  assert.deepEqual(bal(), { credits: 464.2, frozen: 0 });
  const ledger = db.prepare("SELECT kind,amount FROM credit_ledger WHERE ref='tok-1' ORDER BY id").all()
    .map((r) => [r.kind, r.amount]);
  assert.deepEqual(ledger, [["hold", 86], ["settle", 35.8], ["refund", 50.2]]);
  // failed token job refunds the whole freeze
  db.prepare(`INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,
    reserved_cost_fen,price_version,provider,model_id,upstream_model_id,billing_type,estimated_tokens)
    VALUES('tok-2','a','key-token-654321','fp','720P',5,86,477,1,'eva','eva-token-doubao-seedance-2-0-260128','doubao-seedance-2-0-260128','per_token',108000)`).run();
  db.prepare("UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id='tok-2'").run();
  assert.deepEqual(bal(), { credits: 464.2, frozen: 0 });
});
