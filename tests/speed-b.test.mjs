import test from "node:test"; import assert from "node:assert"; import { readFileSync } from "node:fs";
const llm=readFileSync("src/lib/eva-llm.ts","utf8"), route=readFileSync("src/app/api/eva-assistant/chat/route.ts","utf8"), page=readFileSync("src/app/language/page.tsx","utf8");
test("SPEED-B stream",()=>{assert.match(llm,/stream: true/);assert.match(llm,/include_usage/);assert.match(route,/text\/event-stream/);assert.match(route,/stream_interrupted/);assert.match(route,/no-transform/);assert.match(page,/stream: true/);assert.match(page,/getReader/);});
