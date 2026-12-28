import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canvasReplica, SyncFailure } from "../src/lib/canvas-replica.ts";
import { setTimeout as wait } from "node:timers/promises";

function setup(extra = {}) {
  const writes = [], choices = [], accepted = [], statuses = [];
  const io = {
    initial: { name: "new" }, pristine: true, delay: 0,
    read: async () => null, write: async (_, n) => n + 1,
    ...extra,
  };
  const s = canvasReplica({
    ...io, fingerprint: JSON.stringify,
    write: (state, base) => { writes.push([state.name, base]); return io.write(state, base); },
    conflict: p => choices.push(p), accept: p => accepted.push(p),
    status: (msg, retry) => statuses.push([msg, retry]),
  });
  return { s, writes, choices, accepted, statuses };
}
test("missing cloud project uploads an existing local draft without waiting for another edit", async () => {
  const { s, writes } = setup({ pristine: false });
  await s.start(); await wait(15);
  assert.deepEqual(writes, [["new", 0]]);
});
test("an edit during initial GET wins protection even if there are no nodes", async () => {
  const pending = Promise.withResolvers();
  const x = setup({read: () => pending.promise});
  const run = x.s.start();
  x.s.change({name:"renamed"});
  pending.resolve({version:2,state:{name:"remote"}});
  await run;
  assert.equal(x.choices[0].version, 2);
  assert.equal(x.accepted.length, 0);
  await x.s.resolve(false);
  assert.deepEqual(x.writes,[["renamed",2]]);
  assert.equal(x.choices.at(-1), undefined);
});
test("one in-flight PUT; later edits coalesce and advance only from its exact receipt", async () => {
  const pending = Promise.withResolvers();
  const x = setup({write: (_, n) => n ? 2 : pending.promise});
  await x.s.start();
  x.s.change({name:"A"}); await wait(15);
  x.s.change({name:"B"}); x.s.change({name:"C"}); await wait(15);
  assert.equal(x.writes.length, 1);
  pending.resolve(1); await wait(15);
  assert.deepEqual(x.writes,[["A",0],["C",1]]);
  assert.deepEqual(x.statuses.at(-1),["已云同步",false]);
});
test("409 during explicit local choice reopens conflict, never forces a second PUT", async () => {
  let version = 3;
  const x = setup({pristine:false,read:async()=>({version:version++,state:{name:"cloud"}}),write:async()=>"conflict"});
  await x.s.start();
  await x.s.resolve(false); await wait(15);
  assert.equal(x.choices.at(-1).version,4);
  assert.deepEqual(x.writes,[["new",3]]);
  x.s.resolve(true);
  assert.equal(x.accepted.at(-1).name,"cloud");
});
test("lost receipt is reconciled by GET, not a second blind PUT", async () => {
  let remote = null;
  const x = setup({read:async()=>remote,write:async(state)=>{remote={state,version:1};throw Error("lost");}});
  await x.s.start(); x.s.change({name:"A"}); await wait(15);
  assert.equal(x.statuses.at(-1)[1],true);
  await x.s.retry(); await wait(15);
  assert.equal(x.writes.length,1);
  assert.deepEqual(x.statuses.at(-1),["已云同步",false]);
});
test("remote deletion is not recreated without an explicit choice", async () => {
  let cloud = {version:9,state:{name:"B"}};
  const x = setup({read:async()=>cloud,write:async()=>"conflict"});
  await x.s.start(); cloud=null;
  x.s.change({name:"C"}); await wait(15);
  assert.equal(x.choices.at(-1),null);
  x.s.resolve(true);
  assert.equal(x.writes.length,1);
  assert.equal(x.accepted.length,1);
});
test("closed account ignores a late cloud reply",async()=>{
  const deferred=Promise.withResolvers();
  const x=setup({read:()=>deferred.promise});
  const run=x.s.start(); x.s.close();
  deferred.resolve({version:1,state:{name:"A"}});
  await run;
  assert.equal(x.accepted.length,0);
  assert.equal(x.choices.length,0);
});
test("413 or malformed acknowledgement cannot mark edits saved",async()=>{
  for (const write of [async()=>{throw new SyncFailure("413");},async()=>8]) {
    const x=setup({write});
    await x.s.start(); x.s.change({name:"big"}); await wait(15);
    assert.equal(x.statuses.at(-1)[1],true);
    assert.equal(x.writes.length,1);
  }
});
test("owner check precedes cloud access and tail content participates in intent",()=>{
  const page=readFileSync("src/app/canvas/page.tsx","utf8");
  const route=readFileSync("src/app/api/canvas/projects/route.ts","utf8");
  assert.equal(route.match(/expected !== user.id/g)?.length,2);
  assert.equal(route.match(/status: 412/g)?.length,2);
  assert.match(page,/X-Canvas-Owner/);
  assert.match(page,/JSON.stringify\(\[userId, image.data.imageDataUrl, lastImage\?\.data.imageDataUrl/);
  assert.match(page,/addEventListener\("pagehide", flush\)/);
  assert.match(page,/addEventListener\("online", online\)/);
});
