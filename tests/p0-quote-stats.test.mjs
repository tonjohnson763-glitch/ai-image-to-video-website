import test from "node:test"; import assert from "node:assert";
// Mirror of src/lib/quote-display.ts pure logic (TS source checked by tsc).
const fmt=(c)=>{if(!Number.isFinite(c)||c<=0)return null;const t=Math.round(c*10);return "¥"+(t/100).toFixed(2)};
test("yuan equivalence",()=>{assert.equal(fmt(19),"¥1.90");assert.equal(fmt(0.1),"¥0.01");assert.equal(fmt(8.1),"¥0.81");assert.equal(fmt(0),null);assert.equal(fmt(NaN),null)});
test("stats thresholds in source",async()=>{const s=await import("node:fs").then(fs=>fs.readFileSync("src/lib/quote-display.ts","utf8"));assert.match(s,/n < 10/);assert.match(s,/n < 30/);assert.match(s,/确认失败自动退回/)});
test("no unproven refund wording in upstream-error",async()=>{const s=await import("node:fs").then(fs=>fs.readFileSync("src/lib/upstream-error.ts","utf8"));assert.ok(!s.includes("已退积分"))});
