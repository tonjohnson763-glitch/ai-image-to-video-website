import test from "node:test";
import assert from "node:assert/strict";
import { publicModelId, internalModelCandidates, cleanDisplayName, sanitizePublicModel } from "../src/lib/public-model.ts";
test("public ids hide upstream prefix, legacy candidates map back", () => {
  assert.equal(publicModelId("eva-seedance-2-6-second-line-l"), "v-seedance-2-6-second-line-l");
  assert.equal(publicModelId("eva-req-h3-dialogue"), "vr-h3-dialogue");
  assert.equal(publicModelId("eva-llm-gpt-6.3-astra"), "llm-gpt-6.3-astra");
  assert.ok(internalModelCandidates("v-seedance-2-6-second-line-l").includes("eva-seedance-2-6-second-line-l"));
});
test("channel aliases neutralized, base name kept", () => {
  assert.ok(!/线路|官转|特价|满血|EVA/.test(cleanDisplayName("Seedance 2.6 线路L")));
  assert.ok(cleanDisplayName("Seedance 2.6 线路L").startsWith("Seedance 2.6"));
  assert.ok(!/EVA/.test(cleanDisplayName("HappyWan (EVA)")));
});
test("sanitize drops internal fields, keeps per-second price precision", () => {
  const out = sanitizePublicModel({ id: "eva-x", name: "X 线路J", desc: "EVA按秒", provider: "eva", upstreamUnavailable: true, testSpec: null, priceKnown: true, creditsPerSecond: 1.6074, creditsPerSecondByResolution: { "720P": 0.9396 } });
  assert.equal(out.id, "v-x"); assert.equal(out.creditsPerSecond, 1.6074);
  assert.equal(out.creditsPerSecondByResolution["720P"], 0.9396);
  for (const k of ["provider", "upstreamUnavailable", "testSpec", "priceKnown"]) assert.ok(!(k in out), k);
  assert.ok(!/EVA/.test(out.desc));
});
test("collapse repeated neutral tiers across separators without losing resolution", () => {
  assert.equal(cleanDisplayName("HappyWan NV · 线路 L · 720P"), "HappyWan 档位 · 720P");
  assert.equal(cleanDisplayName("Seedance · 满血 · 官转 · 线路 P"), "Seedance · 档位");
});
