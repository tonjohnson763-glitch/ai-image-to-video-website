import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("astra pad cap length settlement",()=>{
  const pol=read("src/lib/eva-llm-policy.ts"),lib=read("src/lib/eva-llm.ts"),route=read("src/app/api/eva-assistant/chat/route.ts"),settle=read("src/lib/eva-settlement.ts");
  assert.match(pol,/4096/); assert.match(pol,/1000,2000,4000/);
  assert.match(lib,/fr !== "stop" && fr !== "length"/);
  assert.match(route,/inputPad\(model\)/); assert.match(route,/delivery: finishReason === "length" \? "truncated"/);
  assert.match(settle,/policy_version>=2/); assert.match(settle,/review_deadline_at/);
  assert.doesNotMatch(settle,/recovery_timeout/);
});
