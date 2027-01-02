import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { buildSync } from "esbuild";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { safeStorage, storageWarning } from "../src/lib/browser-compat.ts";
import { secureUUID, RequestKeys, withDeadline } from "../src/lib/generation-client.ts";
import { readVideoPromptDraft, writeVideoPromptDraft, clearVideoPromptDraft } from "../src/lib/prompt-draft.ts";
import { userStorageKey } from "../src/lib/user-storage.ts";

function browser(t, backing) {
  globalThis.window = { location: { search: "" }, matchMedia: () => ({matches:false}), ...backing };
  t.after(() => { delete globalThis.window; });
}

test("four page renders survive a SecurityError on the storage getter", t => {
  browser(t);
  Object.defineProperty(window, "localStorage", { get() { throw new DOMException("", "SecurityError"); } });
  const require = createRequire(import.meta.url);
  for (const path of ["", "image/", "language/", "canvas/"]) {
    const { outputFiles } = buildSync({ entryPoints: ["src/app/" + path + "page.tsx"],
      platform: "node", format: "cjs", packages: "external", bundle: true, write: false, jsx: "automatic" });
    const mod = { exports: {} };
    Function("module", "exports", "require", outputFiles[0].text)(mod, mod.exports, require);
    assert.match(renderToString(createElement(mod.exports.default)), /<main/);
  }
  assert.equal(safeStorage.set("blocked", "edit"), false);
  assert.equal(safeStorage.get("blocked"), "edit");
  assert.match(storageWarning(), /仅保存在内存/);
});

test("quota leaves old snapshots readable, later edits and deletes shadow stale disk values", t => {
  let writes = 0, full = true;
  const disk = new Map([["old", "original"], ["untouched", "readable"]]);
  browser(t, { localStorage: {
    getItem: k => disk.get(k) ?? null,
    setItem(k,v) { writes++; if (full) throw new DOMException("", "QuotaExceededError"); disk.set(k,v); },
    removeItem(k) { if (full) throw new DOMException("", "SecurityError"); disk.delete(k); },
  } });
  assert.equal(safeStorage.get("old"), "original");
  assert.equal(writes, 0);
  assert.equal(safeStorage.setItem("old", "edit"), "memory");
  assert.equal(safeStorage.get("old"), "edit");
  assert.equal(safeStorage.get("untouched"), "readable");
  assert.equal(safeStorage.removeItem("old"), "memory");
  assert.equal(safeStorage.get("old"), null);
  assert.equal(disk.get("old"), "original");
  full = false;
  assert.equal(safeStorage.setItem("old", "continued"), "persistent");
  assert.equal(disk.get("old"), "continued");
  assert.equal(safeStorage.removeItem("old"), "persistent");
  assert.equal(disk.has("old"), false);
  safeStorage.remove("blocked");
  assert.equal(storageWarning(), "");
});

test("failed reads cannot destroy an existing snapshot on autosave", t => {
  let writes = 0;
  browser(t, { localStorage: {
    getItem() { throw new DOMException("", "SecurityError"); },
    setItem() { writes++; },
  } });
  assert.equal(safeStorage.get("private"), null);
  assert.equal(safeStorage.setItem("private","edit"), "memory");
  assert.equal(writes, 0);
  assert.equal(safeStorage.get("private"), "edit");
  assert.equal(writeVideoPromptDraft({setItem(){throw Error();}}, "A", "edit"), "failed");
});

test("A, logout, B, A retain distinct drafts and histories with delayed A writes", () => {
  const history = owner => userStorageKey("history", owner);
  function edit(owner, value) {
    assert.equal(writeVideoPromptDraft(safeStorage, owner, value), "memory");
    return () => safeStorage.setItem(history(owner), value);
  }
  const late = edit("A", "one");
  edit(null, "guest")();
  edit("B", "two")();
  late();
  for (const [id, value] of [["B","two"],[null,"guest"],["A","one"]]) {
    assert.equal(readVideoPromptDraft(safeStorage, id), value);
    assert.equal(safeStorage.get(history(id)), value);
  }
  clearVideoPromptDraft(safeStorage,"A");
  assert.equal(readVideoPromptDraft(safeStorage, "B"), "two");
});

test("deadline without timeout/any cancels, detaches listeners and clears timers", async t => {
  for (const name of ["timeout","any"]) {
    const descriptor = Object.getOwnPropertyDescriptor(AbortSignal,name);
    Object.defineProperty(AbortSignal,name,{value:undefined,configurable:true});
    t.after(() => Object.defineProperty(AbortSignal,name,descriptor));
  }
  const parent = new AbortController();
  const remove = t.mock.method(parent.signal, "removeEventListener");
  const clear = t.mock.method(globalThis, "clearTimeout");
  const wait = signal => new Promise(resolve => signal.addEventListener("abort", () => resolve(signal.aborted)));
  assert.equal(await withDeadline(2, parent.signal, wait), true);
  const task = withDeadline(5000, parent.signal, wait);
  parent.abort();
  assert.equal(await task, true);
  assert.equal(await withDeadline(5000, parent.signal, async s => s.aborted), true);
  await assert.rejects(withDeadline(5000, undefined, async () => { throw Error("offline"); }));
  assert.ok(clear.mock.calls.length >= 4);
  assert.ok(remove.mock.calls.length >= 2);
});

test("secure v4 fallback and fail closed without digest or entropy", () => {
  const fallback = { subtle: crypto.subtle, getRandomValues: crypto.getRandomValues.bind(crypto) };
  assert.match(secureUUID(fallback), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  for (const api of [{}, {subtle:crypto.subtle}, {randomUUID:()=> "unsafe"}])
    assert.throws(() => secureUUID(api), /升级浏览器/);
});

test("concurrent intents and ambiguous network recovery share one id until accepted", async () => {
  const keys = new RequestKeys();
  const submit = () => keys.acquire("node", "same input");
  const [a,b] = await Promise.all([submit(), submit()]);
  assert.equal(a.key,b.key);
  const replay = await submit();
  assert.equal(a.key,replay.key);
  replay.accept();
  assert.notEqual((await submit()).key,a.key);
});

test("language page effects isolate restored chats and edits across A → logout → B → A", t => {
  const disk = new Map();
  const writes = [];
  for (const owner of ["A","guest","B"]) {
    disk.set("language-draft-v2:" + owner, owner);
    disk.set("language-sessions-v2:" + owner, JSON.stringify([{id:owner,title:owner,msgs:[]}]));
  }
  browser(t, { addEventListener() {}, removeEventListener() {}, localStorage: {
    getItem: key => disk.get(key) ?? null,
    setItem(key, value) { writes.push([key,value]); disk.set(key,value); },
  } });
  const render = languageRenderer();
  let view = render();
  for (const [id, expected] of [["A","A"],[null,"guest"],["B","B"],["A","A!"]]) {
    writes.length = 0;
    view.auth(id ? {id} : null);
    render();
    assert.equal(writes.length, 0);
    view = render();
    assert.equal(view.input.value, expected);
    view.input.onChange({target:{value:expected+"!"}});
    view = render();
    for (const [name, value] of writes) {
      assert.ok(name.endsWith(":" + (id ?? "guest")));
      if (name.startsWith("language-sessions")) assert.equal(JSON.parse(value)[0].id, id ?? "guest");
    }
  }
});

function languageRenderer(interval = () => 0) {
  // Render the actual page and execute effects after each commit, including
  // the first render where setSessions has not yet reached the save effects.
  let slots, index, effects;
  function useState(initial) {
    const i = index++, state = slots;
    if (!(i in state)) state[i] = typeof initial === "function" ? initial() : initial;
    return [state[i], next => { state[i] = typeof next === "function" ? next(state[i]) : next; }];
  }
  const hooks = { useState, useRef: value => useState({current:value})[0],
    useMemo: fn => fn(), useCallback: fn => fn, useEffect: fn => effects.push(fn) };
  const require = createRequire(import.meta.url);
  const mod = {exports:{}};
  const {outputFiles} = buildSync({entryPoints:["src/app/language/page.tsx"], bundle:true,
    format:"cjs", platform:"node", packages:"external", write:false, jsx:"automatic"});
  Function("module","exports","require","setInterval",outputFiles[0].text)(mod,mod.exports,
    name => name === "react" ? hooks : require(name), interval);
  const root = [];
  let child, key;
  function render() {
    slots = root; index = 0; effects = [];
    const page = mod.exports.default();
    if (page.key !== key) { key = page.key; child = []; }
    slots = child; index = 0;
    const tree = page.type(page.props);
    effects.forEach(fn => fn());
    const nodes = [];
    function walk(el) {
      if (Array.isArray(el)) return el.forEach(walk);
      if (el?.props) { nodes.push(el.props); walk(el.props.children); }
    }
    walk(tree);
    return { nodes, auth:nodes.find(p=>p.onAuthChange).onAuthChange, input:nodes.find(p=>p["aria-label"]==="输入问题") };
  }
  return render;
}

test("language JSON fallback, double click, lost reply and foreground lookup use one snapshot", async t => {
  const disk = new Map(), events = new Map(), calls = [];
  let logins = 0;
  browser(t, {
    dispatchEvent() { logins++; },
    addEventListener(name, fn) { events.set(name, fn); }, removeEventListener() {},
    localStorage: {
      getItem: key => disk.get(key) ?? null,
      setItem: (key, value) => disk.set(key, value),
      removeItem: key => disk.delete(key),
    },
  });
  globalThis.document = { visibilityState:"hidden", addEventListener:window.addEventListener, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  const results = [new Response("{"), Response.json({error:"login"}, {status:401}),
    Response.json({error:"pending"}, {status:409}), Response.json({text:"已完成"})];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url,"/api/gen/chat");
    calls.push({key:init.headers["Idempotency-Key"], ...JSON.parse(init.body)});
    return results.shift();
  });
  const render = languageRenderer();
  render().auth({id:"A"});
  render();
  render().input.onChange({target:{value:"你好"}});
  const click = render().nodes.find(p => p["aria-label"] === "发送").onClick;
  const original = globalThis.ReadableStream;
  try {
    globalThis.ReadableStream = undefined;
    click(); click();
  } finally { globalThis.ReadableStream = original; }
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  assert.equal(calls.length,1);
  assert.equal(calls[0].stream,false);
  assert.equal(calls[0].checkOnly,false);
  assert.equal(calls[0].owner,"A");
  render();
  // Simulate the WebView discarding the page in the background.
  const restored = languageRenderer();
  restored().auth({id:"A"});
  restored();
  restored();
  events.get("visibilitychange")();
  assert.equal(calls.length,1);
  document.visibilityState = "visible";
  for (let i=0; i<3; i++) {
    events.get("visibilitychange")();
    await flush();
    const {message, ...snapshot} = calls[0];
    assert.deepEqual(calls[i+1], {...snapshot, lookupMessage:message, checkOnly:true});
    restored();
  }
  assert.equal(logins,1);
  assert.equal(JSON.parse(disk.get("language-sessions-v2:A"))[0].msgs.at(-1).content,"已完成");
  assert.equal([...disk.keys()].some(k => k.startsWith("language-pending-")),false);
});

test("language partial answer survives disconnect and late lookup cannot overwrite completion", async t => {
  const disk = new Map(), events = new Map(), calls = [];
  browser(t, {
    addEventListener(name, fn) { events.set(name, fn); }, removeEventListener() {},
    localStorage: {
      getItem: key => disk.get(key) ?? null,
      setItem: (key, value) => disk.set(key, value),
      removeItem: key => disk.delete(key),
    },
  });
  globalThis.document = { visibilityState:"visible", addEventListener:window.addEventListener, removeEventListener() {} };
  t.after(() => { delete globalThis.document; });
  let controller, finishLookup;
  const stream = new ReadableStream({start(c) { controller = c; }});
  const encode = frame => new TextEncoder().encode("data: "+JSON.stringify(frame)+"\r\n\r\n");
  t.mock.method(globalThis, "fetch", async (_, init) => {
    calls.push(JSON.parse(init.body));
    if (calls.length === 1) return new Response(stream, {headers:{"content-type":"text/event-stream"}});
    if (calls.length === 2) return new Promise(resolve => { finishLookup = resolve; });
    return new Response('data: {"delta":"部分"}\n\n', {headers:{"content-type":"text/event-stream"}});
  });
  const render = languageRenderer();
  render().auth({id:"A"});
  render();
  const send = value => {
    render().input.onChange({target:{value}});
    render().nodes.find(p => p["aria-label"] === "发送").onClick();
    render();
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  t.mock.timers.enable({apis:["setTimeout"]});
  send("问题一");
  t.mock.timers.tick(8000);
  assert.ok(render().nodes.some(p => p.children === "模型正在回复，请勿重复发送"));
  assert.equal(calls[0].stream,true);
  controller.enqueue(encode({delta:"完成"}));
  await flush();
  events.get("visibilitychange")();
  assert.equal(calls[1].checkOnly,true);
  controller.enqueue(encode({done:true,credits:0.1}));
  await flush();
  finishLookup(Response.json({error:"pending"},{status:409}));
  await flush();
  assert.ok(!render().nodes.some(p => p.children === "核查原请求"));
  send("问题二");
  await flush();
  const view = render();
  assert.equal(JSON.parse(disk.get("language-sessions-v2:A"))[0].msgs.at(-1).content,"部分");
  assert.ok(view.nodes.some(p => typeof p.children === "string" && p.children.includes("待核对")));
  assert.equal(calls.filter(c => !c.checkOnly).length,2);
});

test("language pictures resize, preview, clear on model switch and stay out of persisted requests",async t=>{
  const disk=new Map(), calls=[];
  browser(t,{addEventListener(){},removeEventListener(){},localStorage:{
    getItem:k=>disk.get(k)??null,setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k),
  }});
  const data="data:image/jpeg;base64,AAAA";
  const canvas={getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=>data};
  globalThis.Image=class {naturalWidth=4096;naturalHeight=1024;async decode(){}};
  globalThis.document={visibilityState:"hidden",querySelector:()=>null,createElement:()=>canvas,addEventListener(){},removeEventListener(){}};
  t.after(()=>{delete globalThis.Image; delete globalThis.document;});
  const llmModels=["llm-grok-4.7","llm-grok-4.6-test"].map(id=>({id,name:id,available:true,family:"grok"}));
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    if(url.startsWith("/api/mode")) return Response.json({llmModels});
    if(url==="/api/auth/me") return Response.json({});
    calls.push(JSON.parse(init.body));
    return Response.json({text:"ok"});
  });
  const render=languageRenderer();
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  render().auth({id:"A"}); render(); await flush();
  const find=label=>render().nodes.find(p=>p["aria-label"]===label);
  const file=()=>render().nodes.find(p=>p.type==="file");
  const choose=async()=>{
    file().onChange({target:{files:[new File(["x"],"x.png",{type:"image/png"})]}});
    for(let i=0;i<50 && !find("删除第1张图片");i++) await flush();
    assert.ok(find("删除第1张图片"));
  };
  await choose();
  assert.deepEqual([canvas.width,canvas.height],[2048,512]);
  find("删除第1张图片").onClick();
  assert.ok(!find("删除第1张图片"));
  await choose();
  const pick=id=>{
    find("切换模型").onClick();
    render().nodes.find(p=>p.children?.[0]?.props?.children?.[0]===id).onClick();
  };
  pick(llmModels[1].id);
  assert.ok(!file());
  pick(llmModels[0].id);
  assert.ok(!find("删除第1张图片"));
  await choose();
  render().input.onChange({target:{value:"描述图片"}});
  find("发送").onClick();
  assert.equal(file().disabled,true);
  assert.deepEqual(calls[0].images,[data]);
  assert.ok(![...disk.values()].join("").includes(data));
  await flush(); render();
  assert.ok(!find("删除第1张图片"));
  assert.equal(JSON.parse(disk.get("language-sessions-v2:A"))[0].msgs[0].imageCount,1);
});

for (const edit of [false,true]) test("language restores a pending turn, polls to refund and accepts "+(edit?"edited resend":"follow-up"),async t=>{
  const disk=new Map(), calls=[];
  browser(t,{confirm:()=>true,addEventListener(){},removeEventListener(){},localStorage:{
    getItem:k=>disk.get(k)??null,setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k),
  }});
  globalThis.document={visibilityState:"visible",addEventListener(){},removeEventListener(){}};
  t.after(()=>{delete globalThis.document});
  const messages=[{role:"user",content:"第一问"}];
  const intent={key:crypto.randomUUID(),owner:"A",model:"llm-grok-4.7",sessionId:"s",text:"第一问",messages};
  disk.set("language-sessions-v2:A",JSON.stringify([{id:"s",msgs:messages}]));
  disk.set("language-pending-s:A",JSON.stringify(intent));
  let tick;
  const render=languageRenderer(fn=>{tick=fn});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    if(url!=="/api/gen/chat") return Response.json({});
    calls.push({key:init.headers["Idempotency-Key"],...JSON.parse(init.body)});
    if(calls.length===1) return Response.json({code:"duplicate_in_progress",error:"生成中",text:"部分"},{status:409});
    if(calls.length===2) return Response.json({code:"MODEL_FAILED",error:"已退积分",text:"部分回答"},{status:502});
    return Response.json({text:"完成"});
  });
  render().auth({id:"A"});render();render();await flush();
  tick();await flush();
  const view=render();
  assert.equal(JSON.parse(disk.get("language-sessions-v2:A"))[0].msgs.at(-1).content,"部分回答");
  assert.ok(!disk.has("language-pending-s:A"));
  if(edit){
    view.nodes.find(p=>p.children==="编辑").onClick();
    render().nodes.find(p=>p.rows===3).onChange({target:{value:"修改"}});
    render().nodes.find(p=>p.children==="重新发送").onClick();
  }else{
    view.input.onChange({target:{value:"追问"}});
    render().nodes.find(p=>p["aria-label"]==="发送").onClick();
  }
  await flush();
  assert.deepEqual(calls.map(c=>c.checkOnly),[true,true,false]);
  assert.equal(calls[0].key,intent.key);
  assert.equal(calls[1].key,intent.key);
  assert.notEqual(calls[2].key,intent.key);
  assert.deepEqual(calls[2].messages.map(m=>m.content),edit?["修改"]:["第一问","部分回答","追问"]);
});
