// Offline: exercise the real routes, SQL triggers and consumer with fake
// network/bindings. No account, object storage or remote D1 is involved.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { transformSync } from "esbuild";

const stubs = {
  "next/server": "export const NextResponse=Response,NextRequest=Request,after=p=>{globalThis.background=p}",
  "@/lib/paid-env": "export const bindings=()=>globalThis.p1;export const storage=()=>globalThis.p1?.VIDEOS??null",
  "@/lib/db": `export const getDb=async()=>globalThis.p1.DB,getDatabaseKind=()=>'d1',saveModerationLog=async()=>{},runBatch=async(db,ss)=>{if(typeof db.batch==="function")return db.batch(ss);const o=[];for(const s of ss)o.push(await s.run());return o},batchChanges=r=>r?.meta?.changes??r?.changes`,
  "@/lib/mail": "export const enqueueMail=()=>{},siteUrl=()=>'',mailSendStats=()=>({})",
};
registerHooks({resolve(name, ctx, next) {
  if (stubs[name]) return { shortCircuit:true, url:"data:text/javascript,"+encodeURIComponent(stubs[name]) };
  if (name.startsWith("@/")) return next(new URL("../src/"+name.slice(2).replace(/\.ts$/,"")+".ts",import.meta.url).href,ctx);
  if (name.startsWith("./") && ctx.parentURL?.includes("/src/lib/") && !name.endsWith(".ts"))
    return next(name+".ts",ctx);
  return next(name,ctx);
}});
const chat = (await import("../src/app/api/gen/chat/route.ts")).POST;
const image = (await import("../src/app/api/gen/image/route.ts")).POST;
const { createSession, getCurrentUser } = await import("../src/lib/auth.ts");
const { processEvaImageJob, recoverImages } = await import("../src/lib/eva-image-job.ts");
const { reconcileCalls, refundCall } = await import("../src/lib/eva-settlement.ts");
const client = await import("../src/lib/generation-client.ts");
const llm = { model:"eva-llm-kimi-k3-1-pro-261024", message:"0123456789" };
const img = { model:"eva-img-gemini-2.5-flash-image", prompt:"sunrise", aspect_ratio:"9:16" };
const usage = {prompt_tokens:10,completion_tokens:10,total_tokens:20};
const delta = 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n';
const done = "data: [DONE]\n\n";
const usageEvent = "data: "+JSON.stringify({usage})+"\n\n";
const picture = () => Response.json({data:[{b64_json:"iVBORw0KGgo="}]});

async function fixture(t, legacy=false) {
  process.env.PAID_ACCESS="public";
  for (const prefix of ["EVA_IMAGE","EVA_LLM"]) {
    for (const [key,value] of Object.entries({ENABLED:"true",ADMISSION:"open",API_KEY:"mock",BUDGET_FEN:"100",MAX_REQUESTS:"100"}))
      process.env[prefix+"_"+key]=value;
  }
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for (const f of readdirSync("migrations").filter(f=>f.endsWith(".sql") && (!legacy || f<"0028")).sort())
    db.exec(readFileSync("migrations/"+f,"utf8"));
  db.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at)
      VALUES('u','test@example.invalid','','','now','yes');
    INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('u','fixture','grant',90,'test')`);
  const DB={
    prepare(sql) {
      const stmt=db.prepare(sql);
      return {bind:(...args)=>({
        first:async()=>stmt.get(...args),
        all:async()=>({results:stmt.all(...args)}),
        run:async()=>({meta:stmt.run(...args)}),
      })};
    },
    async batch(queries) {
      db.exec("BEGIN");
      try { for (const q of queries) await q.run(); db.exec("COMMIT"); }
      catch(e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  const objects=new Map();
  const env=globalThis.p1={ DB, VIDEOS:{put:async(k,v)=>objects.set(k,v)}, WAN_QUEUE:{send:async()=>{}} };
  const token=await createSession("u");
  const headers={cookie:"i2v-session="+token};
  const call=(handler,body,key=crypto.randomUUID())=>handler(new Request("https://local.invalid/",{
    method:"POST",headers:{...headers,"Idempotency-Key":key},body:JSON.stringify(body),
  }));
  const fetch=t.mock.method(globalThis,"fetch",async()=>{throw Error("offline");});
  const one=sql=>db.prepare(sql).get();
  const balance=()=>Object.values(one("SELECT credits,frozen FROM users WHERE id='u'"));
  return {db,env,call,one,balance,fetch,headers,objects};
}

test("01 image page unlocks after HTTP failures, network errors and successful replay, keeps polling on 202",async(t)=>{
  // Render the actual JSX with a small hook harness so the assertions include
  // both the submit handler and the button disabled prop on re-render.
  const {code}=transformSync(readFileSync("src/app/image/page.tsx","utf8"),{loader:"tsx",jsx:"automatic",format:"cjs"});
  const fetch=t.mock.method(globalThis,"fetch",async()=>{throw Error("offline")});
  t.mock.method(globalThis,"setTimeout",()=>1);
  const jsx=(type,props)=>({type,props});
  const slots=[];
  let i=0;
  function useState(v) {
    const n=i++;
    if (!(n in slots)) slots[n]=typeof v==="function"?v():v;
    return [slots[n],x=>{slots[n]=typeof x==="function"?x(slots[n]):x;}];
  }
  let effectRan=false;
  const deps={"react/jsx-runtime":{jsx,jsxs:jsx},react:{useState,useRef:v=>useState({current:v})[0],useCallback:f=>f,useEffect:fn=>{if(String(fn).includes("/api/mode"))fn();}},
    "@/lib/browser-compat":await import("../src/lib/browser-compat.ts"),
    "@/lib/generation-client":client,"@/lib/eva-public-catalog":{EVA_IMAGE_PUBLIC:[{id:img.model,name:"mock",family:"mock",available:true,priceKnown:true,creditsPerImage:1}]},
    "@/lib/shop":{CREDIT_SHOP_URL:"/buy"},"@/lib/model-limits":{modelLimit:()=>"提示词≤5000字(本站)",stabilityNote:()=>""},
    "@/lib/credits":{formatCredits:v=>String(v)},"@/lib/user-storage":{userStorageKey:(k,u)=>k+":"+(u??"guest")},
    "@/components/AuthBar":{default:()=>null,openAuth:()=>{}},"@/components/Lightbox":{default:()=>null}};
  const mod={};
  Function("module","require",code)(mod,name=>deps[name]);
  function elements() {
    i=0;
    const nodes=[];
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node?.props) return;
      nodes.push(node);walk(node.props.children);
    }
    walk(mod.exports.default());return nodes;
  }
  elements().find(n=>n.props?.onAuthChange)?.props.onAuthChange({id:"u1",credits:10,emailVerified:true});
  fetch.mock.mockImplementation(async(url)=>String(url).includes("/api/mode")?Response.json({imageModels:[{id:img.model,name:"mock",family:"mock",available:true,creditsPerImage:1}]}):(()=>{throw Error("offline")})());
  elements(); for(let k=0;k<12;k++) await Promise.resolve();
  elements().find(n=>n.type==="textarea").props.onChange({target:{value:"fixture"}});
  const button=()=>elements().find(n=>n.type==="button" && n.props.onClick?.name==="generate").props;
  const attempts = [];
  const offline = async (url, init) => {
    if (String(url).includes("/api/mode")) return Response.json({imageModels:[{id:img.model,name:"mock",family:"mock",available:true,creditsPerImage:1}]});
    attempts.push(init.headers["Idempotency-Key"]);
    throw Error("offline");
  };
  fetch.mock.mockImplementation(offline);
  const click = button().onClick;
  await Promise.all([click(), click()]);
  assert.equal(attempts.length, 1);
  await button().onClick();
  assert.deepEqual(attempts, [attempts[0], attempts[0]]);
  for(const status of [401,402,503,0,200,202]){
    fetch.mock.mockImplementation(async()=>{
      if(!status) throw Error("network");
      return Response.json(status>=400?{error:"denied"}:{id:"abc",images:["a"]},{status});
    });
    await button().onClick();
    assert.equal(button().disabled,status===202,String(status));
  }
});

test("02 batches consume one completion at a time, ignore repeated ticks, stop on failure",async()=>{
  const ids=[];
  const batch=client.videoBatch(4,async i=>{ids.push(i);return String(i)});
  await batch.start();
  await batch.start();
  assert.deepEqual(ids,[1]);
  assert.equal(batch.complete("unrelated"),false);
  assert.equal(batch.complete("1"),true);
  assert.equal(batch.complete("1"),false);
  await Promise.resolve();
  assert.deepEqual(ids,[1,2]);
  batch.stop();
  assert.equal(batch.complete("2"),false);
  assert.deepEqual(ids,[1,2]);
  const resumed=client.videoBatch(4,async i=>{ids.push(i);return String(i)},3);
  await resumed.start();
  assert.equal(resumed.complete("3"),true);
  await Promise.resolve();
  assert.equal(resumed.complete("4"),false);
  assert.deepEqual(ids,[1,2,3,4]);
  const all=client.videoBatch(4,async i=>String(i));
  await all.start();
  for(let n=1;n<=4;n++){assert.equal(all.complete(String(n)),n<4);await Promise.resolve()}
});

for(const stream of [false,true]) test("03 settles actual usage, returns unused hold once on replay, stream="+stream,async t=>{
  const {fetch,call,balance,one}=await fixture(t);
  fetch.mock.mockImplementation(async()=>stream?new Response(delta+usageEvent+done):
    Response.json({choices:[{message:{content:"ok"}}],usage}));
  const key=crypto.randomUUID();
  const r=await call(chat,{...llm,stream},key);
  assert.equal(r.status,200);
  assert.match(await r.text(),/"credits":0.1/);
  assert.deepEqual(balance(),[89.9,0]);
  const row=one("SELECT * FROM eva_calls");
  assert.equal(row.billed_credits,0.1);
  assert.ok(row.held_credits>=1.2);
  assert.equal(one("SELECT count(*) n FROM credit_ledger WHERE ref='"+row.id+"'").n,3);
  assert.equal((await (await call(chat,{...llm,stream},key)).json()).credits,0.1);
  assert.equal(fetch.mock.callCount(),1);
  assert.deepEqual(balance(),[89.9,0]);
});
for(const [why,body] of Object.entries({eof:delta,error:delta+'data: {"error":{"message":"interrupted"}}\n\n'+done,
  malformed:delta+'data: {\n\n'+done,missingUsage:delta+done,partialUsage:delta+'data: {"usage":{"prompt_tokens":10}}\n\n'+done})){
  test("03/04 "+why+" cannot settle or emit done, stale hold is reconciled",async t=>{
    const {db,fetch,call,one,balance,env}=await fixture(t);
    fetch.mock.mockImplementation(async()=>new Response(body));
    const key=crypto.randomUUID();
    const result=await (await call(chat,{...llm,stream:true},key)).text();
    assert.doesNotMatch(result,/"done":true/);
    if (["eof","error","malformed"].includes(why)) {
      assert.match(result,/MODEL_FAILED/);
      assert.equal(one("SELECT state FROM eva_calls").state,"failed_refunded");
      assert.deepEqual(balance(),[90,0]);
      const replay=await (await call(chat,llm,key)).json();
      assert.equal(replay.text,"ok");
      assert.equal(replay.code,"MODEL_FAILED");
    } else {
      assert.match(result,/REVIEW_PENDING/);
      assert.equal(one("SELECT state FROM eva_calls").state,"delivery_pending");
      assert.ok(balance()[1]>0);
      assert.equal((await call(chat,llm,key)).status,409);
    }
    db.exec("UPDATE eva_calls SET updated_at=datetime('now','-16 minutes')");
    await reconcileCalls(env.DB);await reconcileCalls(env.DB);
    assert.deepEqual(balance(),[90,0]);
    assert.equal(fetch.mock.callCount(),1);
  });
}

test("05 insert failure atomically rolls back task, hold and budget",async t=>{
  const {db,one,call,balance}=await fixture(t);
  const before=one("SELECT * FROM eva_budget");
  db.exec("CREATE TRIGGER fail_task BEFORE INSERT ON image_tasks BEGIN SELECT RAISE(ABORT,'fixture'); END");
  assert.equal((await call(image,img)).status,503);
  assert.equal(one("SELECT count(*) n FROM eva_calls").n,0);
  assert.deepEqual(one("SELECT * FROM eva_budget"),before);
  assert.deepEqual(balance(),[90,0]);
});

test("05/07 image replay, expired pre-dispatch lease and concurrent deliveries submit once",async t=>{
  const {db,env,one,call,balance,fetch,objects}=await fixture(t);
  const key=crypto.randomUUID();
  const {id}=await (await call(image,img,key)).json();
  assert.equal((await (await call(image,img,key)).json()).id,id);
  assert.deepEqual(balance(),[89.4,0.6]);
  const prepare=env.DB.prepare;
  env.DB.prepare=sql=>{
    if(sql.includes("SELECT i.*")) throw Error("fixture read error");
    return prepare(sql);
  };
  await assert.rejects(processEvaImageJob(env,id),/fixture read/);
  env.DB.prepare=prepare;
  await processEvaImageJob(env,id);
  assert.equal(one("SELECT status FROM image_tasks").status,"claimed");
  db.exec("UPDATE image_tasks SET lease_until=unixepoch()-1");
  fetch.mock.mockImplementation(async()=>picture());
  await Promise.all([processEvaImageJob(env,id),processEvaImageJob(env,id)]);
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(objects.size,1);
  assert.equal(one("SELECT status FROM image_tasks").status,"succeeded");
  assert.equal(one("SELECT state FROM eva_calls").state,"succeeded");
  assert.deepEqual(balance(),[89.4,0]);
  const replay=await (await call(image,img,key)).json();
  assert.ok(replay.images[0].includes(id));
  assert.equal(await refundCall(env.DB,one("SELECT id FROM eva_calls").id,"late"),false);
  assert.deepEqual(balance(),[89.4,0]);
});

test("05 expired dispatch cannot be resubmitted, late success cannot settle refunded work",async t=>{
  const {db,env,one,call,balance,fetch}=await fixture(t);
  const {id}=await (await call(image,img)).json();
  const started=Promise.withResolvers(), gate=Promise.withResolvers();
  fetch.mock.mockImplementation(async()=>{started.resolve();await gate.promise;return picture()});
  const job=processEvaImageJob(env,id);
  await started.promise;
  db.exec("UPDATE image_tasks SET lease_until=unixepoch()-1");
  await recoverImages(env);
  gate.resolve();
  await job;
  await processEvaImageJob(env,id);
  assert.equal(fetch.mock.callCount(),1);
  assert.deepEqual(balance(),[90,0]);
  assert.equal(one("SELECT status FROM image_tasks").status,"failed");
  assert.equal(one("SELECT count(*) n FROM credit_ledger WHERE kind='settle'").n,0);
});

test("06 rejected refund is never advertised as paid, reconciliation releases exactly once",async t=>{
  const {db,env,one,call,balance,fetch}=await fixture(t);
  db.exec("CREATE TRIGGER fail_refund BEFORE INSERT ON credit_ledger WHEN NEW.kind='refund' BEGIN SELECT RAISE(ABORT,'fixture'); END");
  const key=crypto.randomUUID();
  const response=await call(chat,llm,key);
  assert.equal((await response.json()).code,"REFUND_PENDING");
  assert.equal(one("SELECT state FROM eva_calls").state,"refund_pending");
  assert.ok(balance()[1]>0);
  db.exec("DROP TRIGGER fail_refund");
  await Promise.all([reconcileCalls(env.DB),reconcileCalls(env.DB)]);
  assert.deepEqual(balance(),[90,0]);
  assert.equal(one("SELECT count(*) n FROM credit_ledger WHERE kind='refund'").n,1);
  assert.equal((await (await call(chat,llm,key)).json()).code,"MODEL_FAILED");
  assert.equal(fetch.mock.callCount(),1);
});

test("06 legacy debit with an unacknowledged grant never pays a second grant",async t=>{
  const {db,env,one,balance}=await fixture(t,true);
  db.prepare(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,state)
      VALUES('old','u','llm',?,'old',0.6,4,'refund_pending')`).run(llm.model);
  assert.deepEqual(balance(),[89.4,0]);
  db.exec(`INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
      VALUES('u','old-refund','grant',0.6,'model')`);
  db.exec(readFileSync("migrations/0028_eva_settlement.sql","utf8"));
  await reconcileCalls(env.DB);
  assert.deepEqual(balance(),[90,0]);
  assert.equal(one("SELECT state FROM eva_calls").state,"failed_refunded");
});

test("07 canvas re-render preserves uncertain intent even after editing and reverting",async()=>{
  const ref={current:new client.RequestKeys()};
  const render=()=>body=>ref.current.acquire("node",JSON.stringify(body));
  const first=await render()(img);
  assert.notEqual((await render()({...img,prompt:"other"})).key,first.key);
  const replay=await render()(img);
  assert.equal(replay.key,first.key);
  replay.accept();
  assert.notEqual((await render()(img)).key,first.key);
});

test("10 lost queue send: ISO tasks recover after two minutes, never earlier",async t=>{
  const {db,env,one,call,balance,fetch}=await fixture(t);
  env.WAN_QUEUE.send=async()=>{throw Error("lost")};
  fetch.mock.mockImplementation(async()=>picture());
  assert.equal((await call(image,img)).status,202);
  await recoverImages(env);
  assert.equal(fetch.mock.callCount(),0);
  db.exec("UPDATE image_tasks SET created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-121 seconds')");
  await recoverImages(env);await recoverImages(env);
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(one("SELECT status FROM image_tasks").status,"succeeded");
  assert.deepEqual(balance(),[89.4,0]);
});

test("11 disable revokes sessions, blocks both paid routes and releases pending image",async t=>{
  const {db,env,one,call,balance,headers,fetch}=await fixture(t);
  assert.ok(await getCurrentUser(new Request("https://local.invalid",{headers})));
  const {id}=await (await call(image,img)).json();
  db.exec("UPDATE users SET disabled=1");
  assert.equal(one("SELECT count(*) n FROM sessions").n,0);
  assert.equal(await createSession("u"),null);
  assert.equal((await call(chat,llm)).status,401);
  assert.equal((await call(image,img)).status,401);
  assert.throws(()=>db.exec(`INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,state,held_credits)
    VALUES('late','u','image','${img.model}','late',0.6,4,'held',0.6)`),/inactive/);
  await processEvaImageJob(env,id);
  assert.equal(fetch.mock.callCount(),0);
  assert.deepEqual(balance(),[90,0]);
});

test("03 same-key concurrent requests freeze once, and insufficient funds never reach the provider", async t => {
  const { db, call, one, fetch, balance } = await fixture(t);
  const key = crypto.randomUUID();
  fetch.mock.mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: "ok" } }], usage }));
  const responses = await Promise.all([call(chat, llm, key), call(chat, llm, key)]);
  assert.ok(responses.some(r => r.status === 200));
  assert.ok(responses.every(r => [200,409].includes(r.status)));
  assert.equal(one("SELECT count(*) n FROM credit_ledger WHERE kind='hold'").n, 1);
  assert.deepEqual(balance(), [89.9,0]);
  db.exec("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('u','empty','remove',89.9,'test')");
  const budget = one("SELECT * FROM eva_budget");
  assert.equal((await call(chat, llm)).status, 402);
  assert.equal((await call(image, img)).status, 402);
  assert.deepEqual(balance(), [0,0]);
  assert.deepEqual(one("SELECT * FROM eva_budget"), budget);
  assert.equal(fetch.mock.callCount(), 1);
});

test("03/04 over-hold token usage never creates an extra debit or an estimated settlement", async t => {
  const { call, one, fetch, balance } = await fixture(t);
  fetch.mock.mockImplementation(async () => Response.json({
    choices: [{ message: { content: "ok" } }],
    usage: { prompt_tokens: 10, completion_tokens: 100000 },
  }));
  assert.equal((await call(chat, llm)).status, 409);
  const row = one("SELECT * FROM eva_calls");
  assert.equal(row.error, "usage_over_hold");
  assert.equal(row.billed_credits, null);
  assert.equal(balance()[1], row.held_credits);
  assert.equal(one("SELECT count(*) n FROM credit_ledger WHERE kind='settle'").n, 0);
});

test("05/06 refund ledger error leaves visible pending status until credit actually returns", async t => {
  const { db, env, call, one, balance, fetch } = await fixture(t);
  const { id } = await (await call(image, img)).json();
  db.exec("CREATE TRIGGER fail_refund BEFORE INSERT ON credit_ledger WHEN NEW.kind='refund' BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await processEvaImageJob(env, id);
  assert.match(one("SELECT error FROM image_tasks").error, /退款待核对/);
  assert.deepEqual(balance(), [89.4,0.6]);
  db.exec("DROP TRIGGER fail_refund");
  await reconcileCalls(env.DB);
  await processEvaImageJob(env, id);
  assert.match(one("SELECT error FROM image_tasks").error, /已退积分/);
  assert.deepEqual(balance(), [90,0]);
  assert.equal(fetch.mock.callCount(), 1);
});

test("A20 verified login snapshot cannot cross disable and re-enable",async t=>{
  const {db,headers,one}=await fixture(t);
  const version=one("SELECT auth_version FROM users WHERE id='u'").auth_version;
  db.exec("UPDATE users SET disabled=1; UPDATE users SET disabled=0,auth_version=auth_version+1");
  assert.equal(await createSession("u",version),null);
  assert.equal(await getCurrentUser(new Request("https://local.invalid",{headers})),null);
  assert.ok(await createSession("u",version+2));
  assert.equal(one("SELECT count(*) n FROM sessions").n,1);
});

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const visionBody = {model:"llm-gpt-6.3-astra", message:"describe", images:[png],
  messages:[{role:"user",content:"old",imageCount:1},{role:"assistant",content:"ok"},{role:"user",content:"describe"}]};

test("vision: exactly seven public IDs map to token models; reject invalid images before hold", async t=>{
  const {call,one,fetch}=await fixture(t);
  const {EVA_LLM_CATALOG}=await import("../src/lib/eva-llm.ts");
  const {publicModelId}=await import("../src/lib/public-model.ts");
  const {supportsImages}=await import("../src/lib/language-images.ts");
  const allowed=EVA_LLM_CATALOG.filter(m=>supportsImages(publicModelId(m.id)));
  assert.deepEqual(allowed.map(m=>m.upstream).sort(),["gemini-4-neon","gemini-4-hydrogen","gpt-6.3-astra","gpt-6.2-astra","gpt-6.2-sol","grok-4.7","deepseek-v4.1-flash"].sort());
  assert.ok(allowed.every(m=>m.yuanPerCall===null));
  for (const model of ["llm-deepseek-v4.1-flash-1214","eva-llm-gpt-6.2-sol-ultrafast","gemini-4-neon-per-call"])
    assert.equal((await call(chat,{...visionBody,model})).status,400);
  const wide=Buffer.from(png.split(",")[1],"base64");
  wide.writeUInt32BE(2049,16);
  for (const images of [null,[],[null],[png+"!"],[png.replace("png","jpeg")],["https://invalid.test/image.png"],
    [png.slice(0,-8)],Array(5).fill(png),["data:image/png;base64,"+wide.toString("base64")],
    ["data:image/png;base64,"+Buffer.alloc(5242881).toString("base64")]])
    assert.equal((await call(chat,{...visionBody,images})).status,400);
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(one("SELECT count(*) n FROM eva_calls").n,0);
});

test("vision: current turn only, increased hold, actual usage, replay and hash-only lookup",async t=>{
  const {call,one,fetch,balance}=await fixture(t);
  const {imageHash}=await import("../src/lib/language-images.ts");
  const key=crypto.randomUUID();
  fetch.mock.mockImplementation(async()=>Response.json({choices:[{message:{content:"ok"}}],usage}));
  const body={...visionBody,images:Array(4).fill(png)};
  const response=await call(chat,body,key);
  assert.equal(response.status,200);
  const sent=JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.deepEqual(sent.messages[0],{role:"user",content:"old"});
  assert.deepEqual(sent.messages.at(-1).content,[{type:"text",text:"describe"},...body.images.map(url=>({type:"image_url",image_url:{url}}))]);
  const row=one("SELECT * FROM eva_calls");
  assert.ok(row.held_credits>=2 && row.billed_credits===0.1);
  assert.deepEqual(balance(),[89.9,0]);
  assert.ok(!JSON.stringify(row).includes(png));
  assert.equal((await call(chat,body,key)).status,200);
  assert.equal((await call(chat,{...body,images:undefined,checkOnly:true,lookupMessage:body.message,imageHashes:Array(4).fill(await imageHash(png))},key)).status,200);
  assert.equal((await call(chat,visionBody,key)).status,409);
  assert.equal(fetch.mock.callCount(),1);
});

test("vision: stream overrun settles within hold and upstream failure refunds without image details",async t=>{
  const {call,one,fetch,balance}=await fixture(t);
  fetch.mock.mockImplementation(async()=>new Response(delta+'data: {"usage":{"prompt_tokens":90000,"completion_tokens":10}}\n\n'+done));
  const result=await (await call(chat,{...visionBody,stream:true})).text();
  assert.match(result,/"done":true/);
  const row=one("SELECT * FROM eva_calls");
  assert.equal(row.prompt_tokens,90000);
  assert.equal(row.billed_credits,row.held_credits);
  assert.equal(balance()[1],0);
  const before=balance();
  fetch.mock.mockImplementation(async()=>new Response(png,{status:400}));
  assert.equal((await call(chat,visionBody)).status,502);
  assert.deepEqual(balance(),before);
  assert.doesNotMatch(one("SELECT error FROM eva_calls WHERE state='failed_refunded'").error,/data:image/);
});

const lookup = {model:llm.model, checkOnly:true, lookupMessage:llm.message};
test("language disconnect: partial checkpoint, detached completion, one charge across replays",async t=>{
  const {fetch,call,balance,one}=await fixture(t);
  let upstream;
  fetch.mock.mockImplementation(async()=>new Response(new ReadableStream({start(c){upstream=c}})));
  const key=crypto.randomUUID();
  const reader=(await call(chat,{...llm,stream:true},key)).body.getReader();
  upstream.enqueue(Buffer.from(delta));
  await reader.read();
  await reader.cancel();
  const snapshot=await (await call(chat,lookup,key)).json();
  assert.equal(snapshot.code,"duplicate_in_progress");
  assert.equal(snapshot.text,"ok");
  assert.ok(balance()[1]>0);
  upstream.enqueue(Buffer.from(delta+usageEvent+done));
  upstream.close();
  await globalThis.background;
  for(const body of [lookup,llm,lookup])
    assert.equal((await (await call(chat,body,key)).json()).text,"okok");
  assert.deepEqual(balance(),[89.9,0]);
  assert.equal(one("SELECT count(*) n FROM credit_ledger WHERE kind='settle'").n,1);
  assert.equal(fetch.mock.callCount(),1);
});

test("language lookup closes a lost key before a late POST can freeze credits",async t=>{
  const {fetch,call,balance,one}=await fixture(t);
  const key=crypto.randomUUID();
  for(const body of [{...lookup,closeMissing:true},{...lookup,closeMissing:true},llm])
    assert.equal((await (await call(chat,body,key)).json()).code,"REQUEST_CLOSED");
  assert.equal(one("SELECT count(*) n FROM eva_calls").n,0);
  assert.deepEqual(balance(),[90,0]);
  assert.equal(fetch.mock.callCount(),0);
});

test("language orphan: concurrent sweep and reload release once, late completion cannot debit",async t=>{
  const {db,env,fetch,call,balance,one}=await fixture(t);
  let upstream;
  fetch.mock.mockImplementation(async()=>new Response(new ReadableStream({start(c){upstream=c}})));
  const key=crypto.randomUUID();
  const reader=(await call(chat,{...llm,stream:true},key)).body.getReader();
  upstream.enqueue(Buffer.from(delta));
  await reader.read();
  await reader.cancel();
  db.exec("UPDATE eva_calls SET created_at=datetime('now','-4 minutes')");
  await Promise.all([reconcileCalls(env.DB),call(chat,lookup,key)]);
  upstream.enqueue(Buffer.from(usageEvent+done));
  upstream.close();
  await globalThis.background;
  const replay=await (await call(chat,lookup,key)).json();
  assert.equal(replay.code,"MODEL_FAILED");
  assert.equal(replay.text,"ok");
  assert.deepEqual(balance(),[90,0]);
  assert.equal(one("SELECT count(*) n FROM credit_ledger WHERE kind='refund'").n,1);
  assert.equal(fetch.mock.callCount(),1);
});
