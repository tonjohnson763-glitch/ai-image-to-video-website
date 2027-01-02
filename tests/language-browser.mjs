// Run against a local production build with playwright-core and Chromium.
// All API calls are intercepted, including authentication and paid requests.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)("playwright-core");
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||"/usr/bin/chromium"});
const root="http://127.0.0.1:3150";
const models=["llm-grok-4.6","llm-grok-4.7"].map(id=>({id,name:id,family:"Grok",available:true,creditsPerCall:1}));
const user={id:"fixture",email:"test@example.invalid",credits:90,emailVerified:true};
const calls=[];
let response=()=>({text:"回答"});
async function pageFor(options={},api=()=>null) {
  const p=await browser.newPage({...options,serviceWorkers:"block"});
  p.setDefaultTimeout(6000);
  p.on("pageerror",err=>console.error(err.message));
  await p.route("**/*",async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin!==root) return route.abort();
    if(!url.pathname.startsWith("/api/")) return route.continue();
    if(url.pathname==="/api/gen/audio/history") return route.fulfill({json:{...user,items:[],userId:user.id}});
    const custom=api(url.pathname,req);
    if(custom) return route.fulfill(await custom);
    if(url.pathname==="/api/gen/chat"){
      const call={...req.postDataJSON(),key:req.headers()["idempotency-key"]};
      calls.push(call);
      const json=await response(call);
      return route.fulfill({json,status:json.error?409:200});
    }
    const json=url.pathname==="/api/auth/me"?{user}:url.pathname==="/api/mode"?{llmModels:models}:{};
    return route.fulfill({json});
  });
  return p;
}
try {
  const p=await pageFor();
  const input=p.getByLabel("输入问题",{exact:true}), send=p.getByLabel("发送",{exact:true});
  const picker=p.getByLabel("切换模型");
  const ready=async()=>{
    await p.getByText(/余额 90/).waitFor();
    await p.waitForFunction(()=>document.querySelector('[aria-label="切换模型"]')?.innerText.includes("llm-"));
  };
  await p.goto(root+"/language"); await ready();
  await picker.click(); await p.getByRole("button",{name:/llm-grok-4.7/}).first().click();
  await input.fill("图片草稿");
  await p.locator("input[type=file]").setInputFiles({name:"sample.png",mimeType:"image/png",
    buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=","base64")});
  const photo=p.getByLabel("删除第1张图片");
  await photo.waitFor();
  await p.locator('nav a[href="/audio"]').click();
  await p.locator('nav a[href="/language"]').click(); await ready();
  console.log("restored",await input.inputValue(),await picker.innerText(),await photo.count());
  assert.equal(await input.inputValue(),"图片草稿");
  assert.match(await picker.innerText(),/4\.7/);
  await photo.waitFor();
  await p.reload(); await ready(); await photo.waitFor();
  await input.fill("改过的图片草稿"); await send.click();
  await p.getByText("回答",{exact:true}).waitFor();
  assert.equal(calls.length,1); assert.equal(calls[0].images.length,1);
  assert.equal(calls[0].model,models[1].id);
  assert.equal(calls[0].message,"改过的图片草稿");
  console.log("route, reload, photo, model and edited send PASS");
  // Keep a real reader suspended while the status endpoint advances.
  await p.evaluate(()=>{
    const original=window.fetch;
    window.streamStarts=0;
    window.fetch=async (url,init)=>{
      if(url!=="/api/gen/chat" || JSON.parse(init.body).checkOnly) return original(url,init);
      window.streamStarts++;
      window.streamKey=init.headers["Idempotency-Key"];
      return new Response(new ReadableStream({
        start(c) { c.enqueue(new TextEncoder().encode('data: {"delta":"半段"}\n\n')); },
        cancel() { window.cancelled=true; },
      }),{headers:{"Content-Type":"text/event-stream"}});
    };
    window.restoreFetch=()=>{window.fetch=original;};
    window.switchTab=state=>{
      Object.defineProperty(document,"visibilityState",{configurable:true,value:state});
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  response=()=>({code:"duplicate_in_progress",error:"生成中",text:"半段"});
  await input.fill("第二轮"); await send.click();
  await p.getByText("半段",{exact:true}).waitFor();
  await input.fill("下一轮");
  await p.evaluate(()=>{for(let i=0;i<4;i++){window.switchTab("hidden");window.switchTab("visible");}});
  await p.waitForResponse(r=>r.url().endsWith("/api/gen/chat"),{timeout:1500}).catch(()=>{});
  await input.press("Enter");
  assert.equal(await p.evaluate(()=>window.streamStarts),1);
  assert.equal(await input.inputValue(),"下一轮");
  const streamKey=await p.evaluate(()=>window.streamKey);
  response=()=>({text:"半段已完成"});
  await p.evaluate(()=>{window.restoreFetch();window.switchTab("hidden");window.switchTab("visible");});
  await p.getByText("半段已完成",{exact:true}).waitFor();
  await p.waitForFunction(()=>window.cancelled);
  assert.ok(calls.length>1 && calls.slice(1).every(c=>c.checkOnly && c.key===streamKey));
  await send.click();
  await p.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith("language-pending-")));
  assert.equal(calls.at(-1).message,"下一轮");
  assert.equal(calls.at(-1).messages.at(-2).content,"半段已完成");
  console.log("rapid visibility, live lock, same-key lookup, cancel reader and follow-up PASS");
  await p.reload(); await ready();
  p.on("dialog",dialog=>dialog.accept());
  await p.getByRole("button",{name:"编辑",exact:true}).last().click();
  await p.locator('textarea[rows="3"]').fill("编辑后重发");
  response=()=>({text:"重发完成"});
  await p.getByRole("button",{name:"重新发送",exact:true}).click();
  await p.getByText("重发完成",{exact:true}).waitFor();
  assert.equal(calls.at(-1).message,"编辑后重发");
  assert.notEqual(calls.at(-1).key,calls.at(-2).key);
  response=()=>({error:"生成失败",code:"MODEL_FAILED"});
  await input.fill("失败用例"); await send.click();
  await p.getByText("生成失败",{exact:true}).waitFor();
  await input.fill("可继续");
  await p.locator('nav a[href="/image"]').click();
  await p.locator('nav a[href="/language"]').click(); await ready();
  assert.equal(await input.inputValue(),"可继续");
  response=()=>({text:"继续完成"}); await send.click();
  await p.getByText("继续完成",{exact:true}).waitFor();
  console.log("edit resend, failure, route return and immediate submit PASS");
  // Leave before a POST acknowledges. A new document must make only a
  // same-key check. A second reload while it is live must not re-submit.
  const start=calls.length;
  response=call=>call.checkOnly?{error:"处理中",code:"duplicate_in_progress"}:new Promise(()=>{});
  await input.fill("跨页生成");
  const posted=p.waitForRequest(r=>r.url().endsWith("/api/gen/chat")&&!r.postDataJSON().checkOnly);
  await send.click(); await posted;
  await input.fill("切回就发");
  await p.locator('nav a[href="/audio"]').click();
  await p.locator('nav a[href="/language"]').click(); await ready();
  await p.getByText("正在恢复原回复，请稍候").waitFor();
  assert.equal(await send.isDisabled(),true);
  response=()=>({text:"跨页恢复完成"});
  await p.reload(); await ready();
  await p.getByText("跨页恢复完成",{exact:true}).waitFor();
  assert.equal(await input.inputValue(),"切回就发");
  assert.equal(await send.isEnabled(),true);
  const recovery=calls.slice(start);
  assert.ok(recovery.length>=3 && !recovery[0].checkOnly);
  assert.ok(recovery.slice(1).every(c=>c.checkOnly && c.key===recovery[0].key));
  response=()=>({text:"追问完成"});
  await send.click(); await p.getByText("追问完成",{exact:true}).waitFor();
  assert.equal(calls.at(-1).message,"切回就发");
  assert.equal(calls.at(-1).messages.at(-2).content,"跨页恢复完成");
  console.log("pending POST across navigation and reload, same key and fresh follow-up PASS");
  await p.close();

  response=()=>({text:"继续完成"});
  const mobile={viewport:{width:360,height:568},isMobile:true,hasTouch:true};
  const touch=await pageFor(mobile);
  await touch.goto(root+"/language");
  await touch.getByText(/余额 90/).waitFor();
  await touch.getByLabel("切换模型").tap();
  await touch.getByRole("button",{name:/llm-grok-4.7/}).first().tap();
  await touch.getByLabel("输入问题").fill("手机提问");
  await touch.getByLabel("发送",{exact:true}).tap();
  await touch.getByText("继续完成",{exact:true}).waitFor();
  assert.equal(calls.at(-1).model,models[1].id);
  await touch.goto(root+"/canvas");
  await touch.getByRole("button",{name:"添加节点",exact:true}).tap();
  const menu=touch.locator("#canvas-add-menu > div");
  await menu.waitFor();
  const box=await menu.boundingBox();
  assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=360 && box.y+box.height<=568);
  const cdp=await touch.context().newCDPSession(touch);
  for(const y of [340,300,245,180,115,80]){
    await cdp.send("Input.dispatchTouchEvent",{type:y===340?"touchStart":"touchMove",touchPoints:[{x:110,y}]});
  }
  await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await touch.waitForFunction(()=>document.querySelector("#canvas-add-menu > div")?.scrollTop>0);
  const last=menu.getByRole("button").last();
  await last.tap();
  await menu.waitFor({state:"hidden"});
  console.log("360x568 touch model selection, send, menu bounds, swipe and bottom item PASS");
  await touch.close();

  const audio=await pageFor({},path=>path==="/api/mode"?{json:{audioOpen:true,audioModels:[
    {id:"timed",name:"秒",rate:2,unit:"秒",group:"配音",input:"speech"},
    {id:"free",name:"免费",rate:0,unit:"次",group:"素材",input:"prompt"}]}}:null);
  await audio.goto(root+"/audio");
  await audio.getByText(/按 4 秒预计扣 8 积分/).waitFor();
  await audio.getByText("冻结 12 积分，按实际用量结算，退还差额").waitFor();
  await audio.getByLabel("音频秒数").press("ArrowRight");
  await audio.getByText(/冻结 15 积分/).waitFor();
  await audio.locator("select").selectOption("free");
  await audio.getByText("免费 · 不冻结积分").waitFor();
  console.log("audio estimate, 50% hold, change duration, refund label and free tier PASS");
  await audio.close();

  let verified=false;
  const auth=await pageFor({},(path,req)=>{
    if(path==="/api/auth/me") return {json:{user:null}};
    if(path==="/api/auth/config") return {json:{turnstileSiteKey:null}};
    if(path==="/api/auth/register") return {json:{state:"sent"}};
    if(path==="/api/auth/verify-code") {
      verified=req.postDataJSON().code==="001234";
      return {status:verified?200:400,json:verified?{ok:true}:{error:"验证码错误或已过期"}};
    }
    if(path==="/api/admin") return {status:401,json:{}};
  });
  await auth.goto(root+"/language");
  const button=name=>auth.getByRole("button",{name,exact:true});
  await button("注册").click();
  await auth.locator('input[type="email"]').fill("fixture@example.invalid");
  await auth.locator('input[type="password"]').fill("fixture-only");
  await button("注册并发送验证码").click();
  const code=auth.getByPlaceholder("6位数字验证码");
  await code.fill("123456"); await button("完成注册").click();
  await auth.getByText("验证码错误或已过期",{exact:true}).waitFor();
  await code.fill("001234"); await button("完成注册").click();
  await auth.getByText("注册完成，请重新登录账号").waitFor();
  assert.ok(verified);
  await auth.goto(root+"/admin");
  await auth.getByPlaceholder("管理员口令").fill("wrong-fixture");
  await button("登录").click();
  await auth.getByText("管理员口令错误").waitFor();
  assert.equal(await auth.getByPlaceholder("管理员口令").inputValue(),"");
  assert.equal(await auth.getByText("概览",{exact:true}).count(),0);
  console.log("registration, bad code, leading zero, login and admin gate PASS");
  await auth.close();

  let stall=true;
  const slow=await pageFor({},path=>path==="/api/auth/me" && stall?new Promise(()=>{}):null);
  await slow.goto(root+"/language");
  const retry=slow.getByRole("button",{name:"重新加载账号",exact:true});
  await retry.waitFor({timeout:11000});
  stall=false;
  await retry.click();
  await slow.getByText(/余额 90/).waitFor();
  console.log("Chromium stalled auth timeout, retry and restored account PASS");
} finally {await browser.close();}
