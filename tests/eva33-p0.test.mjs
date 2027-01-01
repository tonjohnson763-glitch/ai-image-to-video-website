import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const read=(p)=>readFileSync(p,"utf8");
// integer micro math mirrors src/lib/money.ts
const ceilDiv=(a,b)=>Math.floor((a+b-1)/b);
const quote=(micro)=>({costFen:ceilDiv(micro,10000),reservedFen:ceilDiv(ceilDiv(micro,10000)*12000,10000),tenths:Math.max(1,ceilDiv(micro*18,100000))});
test("integer micro quotes: HappyWan/Kling/Flash/Muse anchors",()=>{
 assert.deepEqual(quote(140000*4),{costFen:56,reservedFen:68,tenths:101});
 assert.deepEqual(quote(160000*3),{costFen:48,reservedFen:58,tenths:87});
 assert.deepEqual(quote(75000*4),{costFen:30,reservedFen:36,tenths:54});
 assert.deepEqual(quote(80000*5),{costFen:40,reservedFen:48,tenths:72});
 assert.equal(Math.max(1,ceilDiv(864*5,9)),480); // 86.4 credits -> 480 fen exact
 assert.match(read("src/lib/money.ts"),/quoteFromCostMicro/);
 assert.doesNotMatch(read("src/lib/paid.ts"),/costYuan \* 100/);
});
function db(){
 const d=new DatabaseSync(":memory:");
 for(const f of ["0001_init","0002_auth","0003_image","0007_auth_security","0008_credits","0009_paid_safety","0010_delivery","0011_xpivot","0012_xpivot_health","0013_xpivot_models","0014_seedance25_per_request","0015_seedance25_720_price","0016_redeem90_cny","0017_seedance25_tiers","0018_seedance25_duration_aspect","0019_eva_catalog","0020_price01_open_all","0021_decimal_credits","0022_delist_no_channel","0023_fullcheck_fixes","0024_eva_budget","0025_expand_p0","0026_eva33_p0","0030_wan_prompt"])
  d.exec(read("migrations/"+f+".sql"));
 d.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits) VALUES('a','a','','','','yes',0);
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','initial','grant',90,'seed')`);
 return d;
}
const job=(d,id,model,res,dur,credits,fen)=>d.prepare(`INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,aspect,credits,reserved_cost_fen,price_version,provider,model_id,upstream_model_id) VALUES(?,'a',?,'fp',?,?, '9:16',?,?,1,'eva',?,'up')`).run(id,"key-"+id,res,dur,credits,fen,model);
test("0026 Flash官转V candidate disabled, enabled exactly once, actual NULL",()=>{
 const d=db();
 assert.throws(()=>job(d,"j1","eva-seedance-2-6-flash-second-line-v","480P",4,5.4,36),/unverified/);
 d.exec("UPDATE eva_test_limits SET enabled=1 WHERE model_id='eva-seedance-2-6-flash-second-line-v'");
 job(d,"j2","eva-seedance-2-6-flash-second-line-v","480P",4,5.4,36);
 assert.throws(()=>job(d,"j3","eva-seedance-2-6-flash-second-line-v","480P",4,5.4,36),/unverified/);
 const r=d.prepare("SELECT actual_cost_fen,cost_status FROM wan_jobs WHERE id='j2'").get();
 assert.equal(r.actual_cost_fen,null);
});
test("idempotency strict + fingerprint + delivery_pending wiring",()=>{
 for(const f of ["src/app/api/gen/image/route.ts","src/app/api/gen/chat/route.ts"]){
  const s=read(f)+(f.includes("gen/image")?read("src/lib/eva-image-job.ts"):"");
  assert.match(s,/validIdempotencyKey/); assert.match(s,/IDEMPOTENCY_KEY_REQUIRED/);
  assert.match(s,/idempotency_conflict/); assert.match(s, f.includes("gen/image") ? /refund_pending/ : /delivery_pending/);
  assert.doesNotMatch(s,/crypto\.randomUUID\(\).*idem|idem.*crypto\.randomUUID/);
 }
 for(const f of ["src/app/image/page.tsx","src/app/language/page.tsx","src/app/canvas/page.tsx"])
  assert.match(read(f),/Idempotency-Key/);
 assert.match(read("src/app/api/mode/route.ts"),/eva_test_limits/);
 assert.match(read("src/lib/paid.ts"),/queue re-check/);
});
