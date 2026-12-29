import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const page = readFileSync("src/app/page.tsx", "utf8");
const canvas = readFileSync("src/app/canvas/page.tsx", "utf8");
test("paused models not selectable before config loads", () => {
  assert.match(page, /!!videoMode\.snapshot && !!row && !row\.upstreamUnavailable/);
  assert.match(canvas, /disabled=\{m\.unavailable \|\| videoMode\.status\(m\) === "上游暂不可用"\}/);
});
test("request/canvas default prefers EVA over unopened xpivot", () => {
  assert.match(page, /options\.find\(m => m\.provider === "eva"\)/);
  assert.match(canvas, /model: EVA_REQUEST_MODELS\[0\]\.id/);
});
test("catalog count label splits EVA and other lines", () => {
  assert.match(page, /EVA 按次 \{EVA_REQUEST_MODELS\.length\} 个 \+ 其他线路/);
});
