import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-llm-catalog", "./money", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const llm = await import("../src/lib/eva-llm.ts");
const PAUSED = ["eva-llm-gpt-5.6-sol", "eva-llm-gpt-5.6-terra", "eva-llm-gpt-6.1-terra"];

// 2026-12-30 patrol: real-test 503 model_not_found, credits refunded.
// Paused like PR #94: entries kept, unselectable, submit 503 pre-hold.
test("3 offline LLM models paused, other 36 stay open", () => {
  assert.equal(llm.EVA_LLM_CATALOG.length, 44);
  for (const m of llm.EVA_LLM_CATALOG) {
    assert.equal(llm.evaLlmUpstreamUnavailable(m.id), PAUSED.includes(m.id), m.id);
    assert.equal(llm.evaLlmVerified(m.id), !PAUSED.includes(m.id), m.id);
  }
  // upstream alias also blocked, unknown id is not
  assert.equal(llm.evaLlmUpstreamUnavailable("gpt-5.6-sol"), true);
  assert.equal(llm.evaLlmUpstreamUnavailable("gpt-6.1-terra"), true);
  assert.equal(llm.evaLlmUpstreamUnavailable("nope"), false);
  assert.equal(llm.evaLlmUpstreamUnavailable(null), false);
});

test("public models flag paused disabled, entries retained", () => {
  const pub = llm.evaLlmPublicModels();
  assert.equal(pub.length, 44);
  for (const m of pub) {
    assert.equal(m.upstreamUnavailable, PAUSED.includes(m.id), m.id);
    if (PAUSED.includes(m.id)) assert.equal(m.enabled, false, m.id);
  }
});

test("static catalog + language page + chat route enforce pause", () => {
  const cat = readFileSync(new URL("../src/lib/eva-public-catalog.ts", import.meta.url), "utf8");
  for (const id of PAUSED) {
    const line = cat.split("\n").find((l) => l.includes(`id:"${id}"`));
    assert.ok(line && line.includes("available:false"), id);
  }
  assert.equal((cat.match(/available:false/g) || []).length, 3);
  const page = readFileSync(new URL("../src/app/language/page.tsx", import.meta.url), "utf8");
  assert.match(page, /disabled=\{!m\.available\}/);
  assert.match(page, /暂不可用/);
  assert.match(page, /m\.id === prefs\.modelId && m\.available/);
  const route = readFileSync(new URL("../src/app/api/gen/chat/route.ts", import.meta.url), "utf8");
  const guard = route.indexOf("evaLlmUpstreamUnavailable(model)");
  assert.ok(guard > 0 && guard < route.indexOf("INSERT INTO eva_calls"), "reject before hold");
  assert.match(route, /MODEL_UNAVAILABLE/);
});
