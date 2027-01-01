import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("auth limits and spam guidance",()=>{const s=read("src/components/AuthBar.tsx");assert.match(s,/每小时最多 3 封/);assert.match(s,/垃圾箱\/广告邮件并搜索 Keylife/);});
test("happywan request only 480P 2.4",()=>{const s=read("src/lib/eva-request-catalog.ts");assert.match(s,/happywan-request.*prices.*480P.: 2\.4\}/);});
test("audio dedicated key and status",()=>{assert.doesNotMatch(read("src/lib/eva-audio.ts"),/EVA_IMAGE_API_KEY/);assert.match(read("src/app/audio/page.tsx"),/音频待开启/);assert.match(read("src/app/api/mode/route.ts"),/audioOpen/);});
test("canvas zoom sticky",()=>assert.match(read("src/app/canvas/page.tsx"),/sticky bottom-0/));
test("support entry and failure guidance",()=>{assert.match(read("src/components/Nav.tsx"),/客服/);assert.match(read("src/app/buy/page.tsx"),/客服与申诉/);assert.match(read("src/app/page.tsx"),/客服页申诉/);});
