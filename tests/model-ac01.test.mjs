import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const eva = await import("../src/lib/eva.ts");
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// MODEL-AC-01 + happywan price (Jordan 2026-12-29, GPT ruling).
test("happywan-720p cost 4.5 -> sale 81 credits", () => {
  const m = eva.evaRequestModel("eva-req-happywan-720p");
  assert.equal(m.prices["720P"], 4.5);
  assert.equal(eva.evaRequestQuoteCredits(m, "720P"), 81);
  assert.equal(eva.evaRequestUpstreamUnavailable(m.id), false);
});

test("queue guard: paused queued rejected pre-submit, in-flight untouched", () => {
  const paid = read("../src/lib/paid.ts");
  const fn = paid.slice(paid.indexOf("async function processEvaJob"));
  const guard = fn.indexOf("evaRequestUpstreamUnavailable(job.model_id)");
  const submit = fn.indexOf("adapter.submit");
  assert.ok(guard > 0 && guard < submit, "guard before supplier submit");
  assert.match(fn.slice(0, guard), /if \(job\.state === "queued"\) \{/);
  // polling/copying branch has no unavailable guard (in-flight completes)
  const poll = fn.slice(fn.indexOf('job.state === "polling"'));
  assert.doesNotMatch(poll, /evaRequestUpstreamUnavailable/);
  // rejectQueued idempotent: only queued->failed flip releases freeze once
  assert.match(paid, /state='failed',reason='not_submitted' WHERE id=\? AND state='queued'/);
});

test("canvas greys paused models, blocks submit, keeps history nodes", () => {
  const canvas = read("../src/app/canvas/page.tsx");
  assert.match(canvas, /disabled=\{m\.unavailable \|\|/);
  assert.match(read("../src/lib/use-video-mode.ts"), /model\?\.unavailable.*暂不可用/);
  assert.match(canvas, /videoMode\.status\(flModel\)/);
});

test("video page greys paused models; hot prompt never auto-switches", () => {
  const page = read("../src/app/page.tsx");
  assert.match(page, /disabled=\{!available\(m\)\}/);
  assert.match(page, /videoMode\.status\(m\)/);
  assert.match(page, /请重新选择模型（不会自动换模型）/);
  assert.doesNotMatch(page, /已切换到默认模型/);
});

test("models expose unavailable flag for wan3 paused after upstream removal", () => {
  const models = read("../src/lib/models.ts");
  assert.match(models, /unavailable\?: boolean/);
  assert.match(models, /unavailable: m\.unavailable === true/);
  assert.equal(eva.EVA_REQUEST_CATALOG.filter((m) => m.unavailable).length, 1);
});
