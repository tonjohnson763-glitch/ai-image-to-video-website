import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const xpivot = readFileSync("src/lib/xpivot.ts", "utf8");
const eva = readFileSync("src/lib/eva.ts", "utf8");
const paid = readFileSync("src/lib/paid.ts", "utf8");
const helper = readFileSync("src/lib/upstream-error.ts", "utf8");
const page = readFileSync("src/app/page.tsx", "utf8");

test("upstream submit/query errors keep HTTP status + sanitized detail", () => {
  assert.match(xpivot, /upstreamHttpError\("submit", res\)/);
  assert.match(xpivot, /upstreamHttpError\("query", res\)/);
  assert.match(xpivot, /submit_no_id:keys=/);
  assert.equal((eva.match(/upstreamHttpError\("submit", res\)/g) || []).length, 3); // 按秒/按次/按Token
  assert.doesNotMatch(xpivot + eva, /throw Error\("submit failed"\)/);
  assert.match(helper, /Bearer <redacted>/);
  assert.match(helper, /slice\(0, 240\)/);
});

test("uncertain jobs record reason detail and structured log", () => {
  assert.match(paid, /uncertainReason\("submit_uncertain", error\)/);
  assert.match(paid, /xpivot_submit_uncertain/);
  assert.match(paid, /eva_submit_uncertain/);
  assert.doesNotMatch(paid, /review\(env, id, "submit_uncertain", "sending"\)/);
});

test("frontend unknown shows reconciliation text, not queued", () => {
  assert.match(page, /"unknown"/);
  assert.match(page, /提交异常待核账，积分仍冻结，请勿重复提交/);
});
