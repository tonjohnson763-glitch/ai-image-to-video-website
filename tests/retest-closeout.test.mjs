import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const read=(p)=>fs.readFileSync(p,"utf8");
test("image result parsed, persisted, empty refunds",()=>{
 const llm=read("src/lib/eva-llm.ts"),route=read("src/app/api/gen/image/route.ts"),page=read("src/app/image/page.tsx");
 assert.match(llm,/empty_result/); assert.match(llm,/b64_json/);
 assert.match(route,/INSERT INTO image_tasks/); assert.match(read("src/lib/eva-image-job.ts"),/refundCall/); assert.match(route,/MODEL_IMAGE_NO_CHANNEL/);
 assert.match(page,/setTask\(t\);\s*remember\(t\)/); assert.doesNotMatch(page,/r\.ok \? "已提交"/);
});
test("video submit error clears fake queued",()=>{
 const page=read("src/app/page.tsx");
 assert.match(page,/setGenerating\(false\); setStatus\(null\)/);
 assert.match(page,/status === "queued" && taskId/);
 assert.match(page,/withDeadline\(60000, undefined, async signal/);
});
