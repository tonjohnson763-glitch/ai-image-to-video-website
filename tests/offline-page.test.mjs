import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../src/app/offline/page.tsx", import.meta.url), "utf8");

test("offline page is static Chinese fallback with recovery links", () => {
  assert.match(page, /当前处于离线状态/);
  assert.match(page, /href="\/"/);
  assert.match(page, /href="\/canvas"/);
  assert.match(page, /href="\/image"/);
  assert.doesNotMatch(page, /fetch\(|use client/);
});
