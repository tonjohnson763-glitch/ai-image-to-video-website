import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const bar = readFileSync("src/components/AuthBar.tsx", "utf8");
test("auth post has 15s abort timeout, no infinite 请稍候", () => {
  assert.match(bar, /async function post[\s\S]*?new AbortController\(\)/);
  assert.match(bar, /controller\.abort\(\), 15_000/);
  assert.match(bar, /signal: controller\.signal/);
  assert.match(bar, /网络超时，请检查网络后重试/);
  assert.match(bar, /clearTimeout\(timeout\)/);
});
