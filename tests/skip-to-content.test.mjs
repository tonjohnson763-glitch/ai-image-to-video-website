import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const layout = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");

test("root layout has skip-to-content link and target", () => {
  assert.match(layout, /href="#main-content"/);
  assert.match(layout, /跳到主要内容/);
  assert.match(layout, /sr-only focus:not-sr-only/);
  assert.match(layout, /id="main-content" tabIndex=\{-1\}/);
});
