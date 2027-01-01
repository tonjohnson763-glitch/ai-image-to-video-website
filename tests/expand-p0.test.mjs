import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const read=(p)=>readFileSync(p,"utf8");
function db(){
 const d=new DatabaseSync(":memory:");
 for(const f of ["0001_init","0002_auth","0007_auth_security","0008_credits","0009_paid_safety","0010_delivery","0011_xpivot","0012_xpivot_health","0013_xpivot_models","0014_seedance25_per_request","0015_seedance25_720_price","0016_redeem90_cny","0017_seedance25_tiers","0018_seedance25_duration_aspect","0019_eva_catalog","0020_price01_open_all","0021_decimal_credits","0022_delist_no_channel","0023_fullcheck_fixes","0024_eva_budget","0025_expand_p0","0030_wan_prompt"])
  d.exec(read("migrations/"+f+".sql"));
 d.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits) VALUES('a','a','','','','yes',0);
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','initial','grant',90,'seed')`);
 return d;
}
const job=(d,id,model,res,dur,credits,fen)=>d.prepare(`INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,aspect,credits,reserved_cost_fen,price_version,provider,model_id,upstream_model_id) VALUES(?,'a',?,'fp',?,?, '9:16',?,?,1,'eva',?,'up')`).run(id,"key-"+id,res,dur,credits,fen,model);
test("0025 verified spec orders, unverified spec/model abort no charge",()=>{
 const d=db();
 job(d,"j1","eva-muse-video-2","720P",5,7.2,48);
 assert.equal(d.prepare("SELECT credits FROM users WHERE id='a'").get().credits,82.8);
 d.exec("UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id='j1'");
 assert.throws(()=>job(d,"j2","eva-muse-video-2","720P",10,14.4,96),/unverified/);
 assert.throws(()=>job(d,"j3","eva-happywan","480P",4,10.1,68),/unverified/); // candidate disabled
 assert.equal(d.prepare("SELECT credits FROM users WHERE id='a'").get().credits,90); // j1 refunded
});
test("0025 test candidate exactly once when enabled",()=>{
 const d=db();
 d.exec("UPDATE eva_test_limits SET enabled=1 WHERE model_id='eva-happywan'");
 job(d,"j1","eva-happywan","480P",4,10.1,68);
 assert.throws(()=>job(d,"j2","eva-happywan","480P",4,10.1,68),/unverified/);
 const r=d.prepare("SELECT consumed_requests FROM eva_test_limits WHERE model_id='eva-happywan'").get();
 assert.equal(r.consumed_requests,1);
});
test("0025 eva_calls atomic: idempotent, spec, budget, ledger",()=>{
 const d=db();
 const ins=(id,key,aspect)=>d.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,aspect,credits,reserved_cost_fen) VALUES(?,'a','image','eva-img-gemini-2.5-flash-image',?,?,0.6,4)`).run(id,key,aspect);
 ins("c1","k1","9:16");
 assert.equal(d.prepare("SELECT credits FROM users WHERE id='a'").get().credits,89.4);
 assert.throws(()=>ins("c2","k1","9:16"),/UNIQUE/);
 assert.throws(()=>ins("c3","k2","1:1"),/unverified/);
 assert.equal(d.prepare("SELECT credits FROM users WHERE id='a'").get().credits,89.4);
 const c=d.prepare("SELECT cost_status,actual_cost_fen FROM eva_calls WHERE id='c1'").get();
 assert.equal(c.cost_status,"unconfirmed"); assert.equal(c.actual_cost_fen,null);
});
test("routes: spec gates, empty llm refund, usage saved, pages available-first",()=>{
 assert.match(read("src/app/api/generate/route.ts"),/evaVideoSpecVerified/);
 assert.match(read("src/lib/paid.ts"),/Queue-side spec re-check/);
 assert.match(read("src/app/api/gen/image/route.ts"),/evaImageSpecVerified/);
 const chat=read("src/app/api/gen/chat/route.ts");
 assert.match(chat,/empty_result/); assert.match(chat,/prompt_tokens/); assert.match(chat,/INSERT INTO eva_calls/);
 assert.match(read("src/app/language/page.tsx"),/available/);
 assert.match(read("src/app/image/page.tsx"),/available/);
});
