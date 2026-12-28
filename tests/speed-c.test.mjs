import test from "node:test"; import assert from "node:assert"; import { readFileSync } from "node:fs";
const r=(f)=>readFileSync(f,"utf8");
test("SPEED-C async+B2",()=>{
 assert.match(r("src/app/api/eva-image/generate/route.ts"),/202/);
 assert.match(r("src/app/api/eva-image/generate/route.ts"),/eva-image:/);
 assert.match(r("src/lib/eva-image-job.ts"),/status='generating'/);
 assert.match(r("src/lib/eva-image-job.ts"),/images\//);
 assert.match(r("worker.js"),/processEvaImageJob/);
 assert.match(r("src/app/api/image/status/[id]/route.ts"),/mode === "eva"/);
});
