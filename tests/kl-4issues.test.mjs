import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const read=(p)=>fs.readFileSync(p,"utf8");
test("KL-P1-01 pending session skeleton not stale balance",()=>{assert.match(read("src/components/AuthBar.tsx"),/if \(!open && session !== "ready"\)/);});
test("KL-P2-01 unified defaults",()=>{assert.match(read("src/app/image/page.tsx"),/eva-img-gemini-nano-banana-2\.1/);assert.match(read("src/app/language/page.tsx"),/eva-llm-grok-4\.6/);});
test("KL-P2-02 billing switch no auto panel",()=>{const s=read("src/app/page.tsx");assert.doesNotMatch(s,/switchBilling\("(second|request)"\); setOpenPanel/);});
test("KL-P2-03 cover fallback",()=>{assert.match(read("src/app/page.tsx"),/封面加载中/);});
