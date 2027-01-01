import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const f of readdirSync("migrations").filter((x) => x.endsWith(".sql")).sort())
    db.exec(readFileSync("migrations/" + f, "utf8"));
  db.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a','','','','yes',0);
    INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','initial','grant',91.8,'seed')`);
  return db;
}
const bal = (db) => db.prepare("SELECT credits,frozen FROM users WHERE id='a'").get();

test("A-2: 91.8 - 86.4 leaves exactly 5.4 and a 5.4 charge succeeds", (t) => {
  const db = setup(t);
  db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','r1','remove',86.4,'t')").run();
  assert.equal(bal(db).credits, 5.4);
  db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','r2','remove',5.4,'t')").run();
  assert.equal(bal(db).credits, 0);
});

test("A-2: 5.3 cannot afford 5.4; 100 x 0.1 drains 10 exactly", (t) => {
  const db = setup(t);
  db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','r1','remove',86.5,'t')").run();
  assert.equal(bal(db).credits, 5.3);
  assert.throws(() =>
    db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','r2','remove',5.4,'t')").run(),
    /balance/);
  db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','g1','grant',4.7,'t')").run();
  for (let i = 0; i < 100; i++)
    db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a',?,'remove',0.1,'t')").run("c" + i);
  assert.equal(bal(db).credits, 0);
});

test("A-2: wan_jobs reserve/finish quantized (freeze 86.4, refund, freeze 91.8)", (t) => {
  const db = setup(t);
  const job = (id, credits) => db.prepare(`INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,aspect,credits,
    reserved_cost_fen,price_version,provider,model_id,upstream_model_id)
    VALUES(?,'a',?,'fp','720P',5,'9:16',?,100,1,'eva','eva-muse-video-2','muse')`).run(id, "key-" + id, credits);
  job("j1", 86.4);
  assert.deepEqual({ ...bal(db) }, { credits: 5.4, frozen: 86.4 });
  db.prepare("UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id='j1'").run();
  assert.deepEqual({ ...bal(db) }, { credits: 91.8, frozen: 0 });
  job("j2", 91.8);
  assert.deepEqual({ ...bal(db) }, { credits: 0, frozen: 91.8 });
});

test("A-1: image submit carries expectedUserId and server rejects mismatch pre-charge", () => {
  const route = readFileSync("src/app/api/gen/image/route.ts", "utf8");
  assert.match(route, /body\.expectedUserId !== user\?\.id/);
  assert.match(route, /ACCOUNT_CHANGED/);
  assert.ok(route.indexOf("ACCOUNT_CHANGED") < route.indexOf("INSERT INTO eva_calls"));
  for (const page of ["src/app/image/page.tsx", "src/app/canvas/page.tsx"])
    assert.match(readFileSync(page, "utf8"), /expectedUserId: userId/);
});

test("A-2: integer-tenths helpers", async () => {
  const { creditsToTenths, tenthsToCredits, canAfford } = await import("../src/lib/credits.ts");
  assert.equal(creditsToTenths(91.8) - creditsToTenths(86.4), 54);
  assert.equal(tenthsToCredits(54), 5.4);
  assert.equal(canAfford(91.8 - 86.4, 5.4), true);
  assert.equal(canAfford(5.3, 5.4), false);
});
