import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

test("upstream and schema writes run only after response when stale", async () => {
  const src = readFileSync("src/lib/hot-sync.ts","utf8").replace(/^import .*$/gm,"").replace("export async","async").replace("export interface","interface").replace("export type","type");
  let writes = 0, requests = 0, task, state = null;
  const db = {prepare:()=>({first:async()=>state,run:async()=>writes++})};
  const sync = Function("getDb","HOT_PROMPTS_FALLBACK","fetch",
    stripTypeScriptTypes(src)+";return syncHotPromptsIfStale")(
    async()=>db, [], async()=>{requests++;return {ok:false}});
  await sync(false, cb=>task=cb);
  assert.equal(writes+requests,0);
  await task();
  assert.equal(requests,1);
  state = {last_sync_at:new Date().toISOString(),total:10};
  task = null;
  assert.equal((await sync(false,cb=>task=cb)).total,10);
  assert.equal(task,null);
});
