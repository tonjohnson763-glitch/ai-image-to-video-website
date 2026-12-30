import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const eva = await import("../src/lib/eva.ts");

// 2026-12-28: h3-reference rejected twice (alias body + minimal
// official body) with HTTP 400 "Unsupported H3 parameters" via the
// 视频按次 key; EVA route page binds h3-reference to default group.
// Family marked upstream-unavailable, server rejects pre-order.
test("H3 per-request family open (Jordan 2026-12-28 all-open)", () => {
  assert.equal(eva.evaRequestUpstreamUnavailable("eva-req-h3-reference"), false);
  assert.equal(eva.evaRequestUpstreamUnavailable("h3-reference"), false);
  const h3 = eva.EVA_REQUEST_CATALOG.filter((m) => /^h3[-_]/i.test(m.upstream));
  assert.ok(h3.length >= 13);
  const paused7 = ["eva-req-h3-dialogue","eva-req-h3-20s-portrait","eva-req-h3-20s-landscape","eva-req-h3-30s-portrait","eva-req-h3-enhance","eva-req-h3-enhance-fast","eva-req-h3-text-2k"];
  for (const m of h3) assert.equal(eva.evaRequestUpstreamUnavailable(m.id), paused7.includes(m.id), m.id);
  const others = eva.EVA_REQUEST_CATALOG.filter((m) => !/^h3[-_]/i.test(m.upstream) && !m.unavailable);
  for (const m of others) assert.equal(eva.evaRequestUpstreamUnavailable(m.id), false, m.id);
  assert.equal(eva.evaRequestUpstreamUnavailable("nope"), false);
});

test("generate route rejects unavailable H3 before ordering, mode disables it", () => {
  const gen = readFileSync(new URL("../src/app/api/generate/route.ts", import.meta.url), "utf8");
  assert.match(gen, /evaRequestUpstreamUnavailable\(modelId\)/);
  assert.match(gen, /EVA_MODEL_PAUSED/);
  const mode = readFileSync(new URL("../src/app/api/mode/route.ts", import.meta.url), "utf8");
  assert.match(mode, /!evaRequestUpstreamUnavailable\(m\.id\)/);
  const models = readFileSync(new URL("../src/lib/models.ts", import.meta.url), "utf8");
  assert.doesNotMatch(models, /上游暂不可用|待核实/);
});

test("failed status keeps desensitized upstream reason visible in result area", () => {
  const page = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /status === "failed" && error/);
  const status = readFileSync(new URL("../src/app/api/status/[id]/route.ts", import.meta.url), "utf8");
  assert.match(status, /failedError\(job\.reason\)/);
});

// 2026-12-29巡检: 5个按次上游ID从EVA pricing消失, 标暂不可用拒单不扣费。
test("5 missing upstream models deleted from catalog", () => {
  const missing = ["seedance-2-6-flash-ac","seedance-2-5-special-ac","seedance-2-6-flash-limited-ac","happywan-special-ac","seedance-2-6-special-ac"];
  for (const u of missing) {
    assert.ok(!eva.EVA_REQUEST_CATALOG.some((m)=>m.upstream===u), u);
    assert.ok(!eva.EVA_REQUEST_CATALOG.some((m)=>m.id==="eva-req-"+u), u);
  }
  assert.equal(eva.EVA_REQUEST_CATALOG.filter((m) => m.unavailable).length, 7);
  assert.equal(eva.EVA_REQUEST_CATALOG.length, 37);
  const models = readFileSync(new URL("../src/lib/models.ts", import.meta.url), "utf8");
  assert.doesNotMatch(models, /已开放/);
});
