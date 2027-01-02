import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-llm-catalog", "./money", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const llm = await import("../src/lib/eva-llm.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// 2027-01-02: 15 Claude models, cost = base x claude-standard group
// multiplier 4.7666667 (ceil 4dp), sale credits = cost x18 ceil 0.1.
const EXPECTED = {
  "claude-fable-5": [14.3001, 71.5001, 257.5, 1287.1],
  "claude-fable-5-1": [14.3001, 71.5001, 257.5, 1287.1],
  "claude-fable-5-2": [11.4401, 57.2001, 206, 1029.7],
  "claude-haiku-4-5": [1.4301, 7.1501, 25.8, 128.8],
  "claude-haiku-5-5": [0.7203, 3.5803, 13, 64.5],
  "claude-opus-4-6": [7.1501, 35.7501, 128.8, 643.6],
  "claude-opus-4-7": [7.1501, 35.7501, 128.8, 643.6],
  "claude-opus-4-8": [7.1501, 35.7501, 128.8, 643.6],
  "claude-opus-5": [7.1501, 35.7501, 128.8, 643.6],
  "claude-opus-5-5": [5.7201, 28.6001, 103, 514.9],
  "claude-opus-5-6": [7.3002, 36.5003, 131.5, 657.1],
  "claude-sonnet-4-6": [4.2901, 21.4501, 77.3, 386.2],
  "claude-sonnet-5": [2.8601, 14.3001, 51.5, 257.5],
  "claude-sonnet-5-5": [2.8601, 14.3001, 51.5, 257.5],
  "claude-sonnet-5-6": [3.6504, 18.2502, 65.8, 328.6],
};

test("15 Claude entries in catalog, public catalog, limits, migration", () => {
  assert.equal(llm.EVA_LLM_CATALOG.length, 59);
  const claude = llm.EVA_LLM_CATALOG.filter((m) => m.family === "claude");
  assert.equal(claude.length, 15);
  const pub = read("src/lib/eva-public-catalog.ts");
  const limits = read("src/lib/model-limits.ts");
  const mig = read("migrations/0040_claude_language_models.sql");
  for (const [up, [ci, co, si, so]] of Object.entries(EXPECTED)) {
    const m = claude.find((x) => x.upstream === up);
    assert.ok(m, up);
    assert.equal(m.id, `eva-llm-${up}`);
    assert.equal(m.name, up);
    assert.equal(m.inputYuanPerM, ci, up);
    assert.equal(m.outputYuanPerM, co, up);
    assert.equal(m.yuanPerCall, null, up);
    assert.ok(m.priceText.includes(String(ci)) && m.priceText.includes(String(co)), up);
    assert.equal(llm.saleCredits(ci), si, up);
    assert.equal(llm.saleCredits(co), so, up);
    const line = pub.split("\n").find((l) => l.includes(`id:"eva-llm-${up}"`));
    assert.ok(line && line.includes("available:true"), up);
    assert.ok(line.includes(`inputCreditsPerM:${si}`) && line.includes(`outputCreditsPerM:${so}`), up);
    assert.ok(limits.includes(`"eva-llm-${up}"`), up);
    assert.ok(mig.includes(`('eva-llm-${up}','llm',NULL,NULL,NULL,100,0,2000,0,1)`), up);
    assert.equal(llm.evaLlmVerified(m.id), true, up);
    assert.equal(llm.evaLlmUpstreamUnavailable(m.id), false, up);
  }
  assert.match(mig, /INSERT OR IGNORE INTO eva_test_limits/);
});

test("Claude key preferred, falls back to shared language key", () => {
  const prevC = process.env.EVA_CLAUDE_API_KEY;
  const prevL = process.env.EVA_LLM_API_KEY;
  try {
    process.env.EVA_CLAUDE_API_KEY = " claude-group-key ";
    process.env.EVA_LLM_API_KEY = "shared-llm-key";
    assert.equal(llm.evaLlmApiKey({ family: "claude" }), "claude-group-key");
    assert.equal(llm.evaLlmApiKey({ family: "gpt" }), "shared-llm-key");
    delete process.env.EVA_CLAUDE_API_KEY;
    assert.equal(llm.evaLlmApiKey({ family: "claude" }), "shared-llm-key");
    process.env.EVA_CLAUDE_API_KEY = "   ";
    assert.equal(llm.evaLlmApiKey({ family: "claude" }), "shared-llm-key");
  } finally {
    if (prevC === undefined) delete process.env.EVA_CLAUDE_API_KEY; else process.env.EVA_CLAUDE_API_KEY = prevC;
    if (prevL === undefined) delete process.env.EVA_LLM_API_KEY; else process.env.EVA_LLM_API_KEY = prevL;
  }
  const src = read("src/lib/eva-llm.ts");
  assert.equal((src.match(/Bearer \$\{evaLlmApiKey\(m\)\}/g) || []).length, 2);
  // image attachment whitelist unchanged: no Claude added
  assert.doesNotMatch(read("src/lib/language-images.ts"), /claude/i);
});

test("Claude-only configuration enables just Claude and uses its key on submit", async t => {
  const before = process.env;
  process.env = { ...before, EVA_LLM_ENABLED: "true", EVA_LLM_ADMISSION: "open",
    EVA_CLAUDE_API_KEY: "mock-claude", EVA_LLM_BUDGET_FEN: "10", EVA_LLM_MAX_REQUESTS: "1" };
  delete process.env.EVA_LLM_API_KEY;
  t.after(() => { process.env = before; });
  assert.equal(llm.evaLlmRealEnabled(), true);
  const enabled = llm.evaLlmPublicModels().filter(m => m.enabled);
  assert.equal(enabled.length, 15);
  assert.ok(enabled.every(m => m.family === "claude"));
  t.mock.method(globalThis, "fetch", async (_, init) => {
    assert.equal(init.headers.Authorization, "Bearer mock-claude");
    return Response.json({choices:[{message:{content:"ok"}}]});
  });
  assert.equal((await llm.evaChat(enabled[0].id, [])).text, "ok");
});
