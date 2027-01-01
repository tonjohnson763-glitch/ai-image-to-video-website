import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const { stabilityNote, H3_CATALOG_MISSING_IDS } = await import("../src/lib/model-limits.ts");
const models = await import("../src/lib/models.ts");

const MISSING = [
  "eva-req-h3-20s-landscape", "eva-req-h3-20s-portrait",
  "eva-req-h3-30s-portrait", "eva-req-h3-dialogue",
  "eva-req-h3-enhance", "eva-req-h3-enhance-fast", "eva-req-h3-text-2k",
];

test("H3-RISK-01 exactly 7 catalog-missing H3 lines get the targeted warning, still open", () => {
  assert.deepEqual([...H3_CATALOG_MISSING_IDS].sort(), [...MISSING].sort());
  for (const id of MISSING) {
    assert.match(stabilityNote(id), /该模型近期可用性待核实，建议优先选择其他模型/);
    const m = models.EVA_REQUEST_MODELS.find((x) => x.id === id);
    assert.ok(m, id);
    assert.ok(!m.unavailable, `${id} must stay open pending confirmation`);
  }
  // Misleading names carry the site's actual input requirement.
  for (const id of ["eva-req-h3-text-2k", "eva-req-h3-enhance", "eva-req-h3-enhance-fast"])
    assert.match(stabilityNote(id), /需要上传参考图片，暂不支持直接上传视频/);
});

test("H3-RISK-01 other H3 lines keep the generic note, no mislabel", () => {
  const others = models.ALL_VIDEO_MODELS.filter(
    (m) => m.name.includes("H3") && !MISSING.includes(m.id));
  assert.equal(others.length, 11); // 5 per-second + 6 per-request still upstream
  for (const m of others) {
    assert.match(stabilityNote(m.id), /失败.*稳定性待确认/);
    assert.doesNotMatch(stabilityNote(m.id), /近期可用性待核实/);
  }
});

test("CANVAS-STATUS-01 canvas generate button honors dynamic upstream-unavailable", () => {
  const src = readFileSync(new URL("../src/app/canvas/page.tsx", import.meta.url), "utf8");
  const footer = src.slice(src.indexOf('node.kind === "video" && ('));
  assert.match(footer, /videoMode\.status\(catalog\.find/);
  assert.match(footer, /"暂不可用"\)\}? "暂不可用，请重新选择模型"|"暂不可用"\)\? "暂不可用，请重新选择模型"/);
});
