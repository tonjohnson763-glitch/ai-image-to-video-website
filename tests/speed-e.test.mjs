import test from "node:test"; import assert from "node:assert"; import { readFileSync } from "node:fs";
test("SPEED-E range",()=>{
 assert.match(readFileSync("src/lib/storage.ts","utf8"),/getRange/);
 const s=readFileSync("src/app/api/status/[id]/route.ts","utf8");
 assert.match(s,/Accept-Ranges/); assert.match(s,/Content-Range/); assert.match(s,/416/);
});
