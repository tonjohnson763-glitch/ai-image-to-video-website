import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("global error renders standalone document with recovery", async () => {
  const page = await readFile(new URL("../src/app/global-error.tsx", import.meta.url), "utf8");
  assert.match(page, /"use client"/);
  assert.match(page, /<html lang="zh-CN">/);
  assert.match(page, /<body/);
  assert.match(page, /reset\(\)/);
  assert.match(page, /href="\/"/);
  assert.doesNotMatch(page, /error\.message/);
  assert.doesNotMatch(page, /error\.stack/);
});
