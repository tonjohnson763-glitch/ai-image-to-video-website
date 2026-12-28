import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const paid = read("../src/lib/paid.ts");
const status = read("../src/app/api/status/[id]/route.ts");
const page = read("../src/app/page.tsx");
const canvas = read("../src/app/canvas/page.tsx");

test("SPEED-A 服务端轮询: processing重入队, 15/20/30秒自适应, Cron只恢复", () => {
  assert.match(paid, /export function pollDelaySeconds/);
  assert.match(paid, /elapsed > 600 \? 30 : elapsed > 300 \? 20 : 15/);
  // xpivot + eva processing results re-queue instead of bare return
  assert.equal((paid.match(/return requeuePoll\(env, job, due\)/g) ?? []).length, 3);
  // early messages re-queue for their due time (all three providers)
  assert.equal((paid.match(/return requeueWhenDue\(env, job\)/g) ?? []).length, 4);
  assert.doesNotMatch(paid, /if \(!due\) return;/);
});

test("SPEED-A 状态接口: 真实阶段文案替代固定45%", () => {
  assert.doesNotMatch(status, /progress: complete \? 100 : 45/);
  assert.match(status, /stageText:/);
  assert.match(status, /生成中，通常 3-12 分钟/);
  assert.match(status, /job\.state === "copying" \? 95/);
  assert.match(status, /elapsedSeconds:/);
});

test("SPEED-A 前端状态查询: 8秒前台/30秒后台/回前台立即查", () => {
  assert.match(page, /document\.hidden \? 30000 : 8000/);
  assert.match(page, /visibilitychange/);
  assert.doesNotMatch(page, /\}, 2000\);/);
  assert.match(canvas, /\}, 8000\);/);
  assert.doesNotMatch(canvas, /\}, 2500\);/);
});
