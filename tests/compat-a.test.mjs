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
  Function("module","exports","require",outputFiles[0].text)(mod,mod.exports,
    name => name === "react" ? hooks : require(name));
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
    return { auth:nodes.find(p=>p.onAuthChange).onAuthChange, input:nodes.find(p=>p["aria-label"]==="输入问题") };
  }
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
