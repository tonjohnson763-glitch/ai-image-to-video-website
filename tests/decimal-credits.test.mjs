import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of [
    "0001_init", "0002_auth", "0007_auth_security", "0008_credits",
    "0009_paid_safety", "0010_delivery", "0011_xpivot", "0012_xpivot_health",
    "0013_xpivot_models", "0014_seedance25_per_request",
    "0015_seedance25_720_price", "0016_redeem90_cny",
    "0017_seedance25_tiers", "0018_seedance25_duration_aspect", "0030_wan_prompt",
    "0019_eva_catalog", "0020_price01_open_all", "0021_decimal_credits",
  ]) db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  db.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a','','','','yes',0);
    INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','initial','grant',90,'seed')`);
  return db;
}
const bal = (db) => db.prepare("SELECT credits,frozen FROM users WHERE id='a'").get();

test("decimal EVA job freeze 4.4 from 90 credits succeeds (was 可用积分不足)", (t) => {
  const db = setup(t);
  db.prepare(`INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,
    reserved_cost_fen,price_version,provider,model_id,upstream_model_id)
    VALUES('eva-1','a','key-1234567890','fp','720P',4,4.4,100,1,'eva','eva-muse','muse')`).run();
  assert.deepEqual({ ...bal(db) }, { credits: 85.6, frozen: 4.4 });
  // failure refund returns the decimal amount in full
  db.prepare("UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id='eva-1'").run();
  assert.deepEqual({ ...bal(db) }, { credits: 90, frozen: 0 });
});

test("decimal ledger remove/grant (language/image charge) succeeds", (t) => {
  const db = setup(t);
  db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','llm-1','remove',0.1,'m')").run();
  assert.equal(bal(db).credits, 89.9);
  db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','llm-1-refund','grant',0.1,'m')").run();
  assert.equal(bal(db).credits, 90);
});

test("over-balance and sub-0.1 amounts still abort as balance", (t) => {
  const db = setup(t);
  assert.throws(() =>
    db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','x1','remove',90.1,'m')").run(),
    /balance/);
  assert.throws(() =>
    db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','x2','remove',0.05,'m')").run());
  assert.equal(bal(db).credits, 90);
});
