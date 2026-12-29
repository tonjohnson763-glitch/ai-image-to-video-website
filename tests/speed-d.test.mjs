import test from "node:test"; import assert from "node:assert"; import { readFileSync } from "node:fs";
test("SPEED-D cache split",()=>{
 const m=readFileSync("src/app/api/mode/route.ts","utf8");
 assert.match(m,/searchParams\.get\("scope"\)/); assert.match(m,/want\("video"\)/);
 assert.match(readFileSync("src/lib/use-video-mode.ts","utf8"),/scope=video/);
 assert.match(readFileSync("next.config.ts","utf8"),/immutable/);
});
