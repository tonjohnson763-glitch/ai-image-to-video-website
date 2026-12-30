import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const catalog = readFileSync("src/lib/eva-request-catalog.ts", "utf8");
const src = readFileSync("src/lib/upstream-error.ts", "utf8");

test("7 H3 delisted models paused retained, siblings open", () => {
  for (const id of ["eva-req-h3-dialogue","eva-req-h3-20s-portrait","eva-req-h3-20s-landscape","eva-req-h3-30s-portrait","eva-req-h3-enhance","eva-req-h3-enhance-fast","eva-req-h3-text-2k"]) {
    const line = catalog.split("\n").find((l) => l.includes(`"id": "${id}"`));
    assert.ok(line && line.includes('"unavailable": true'), id);
  }
  for (const id of ["eva-req-h3-keyframes","eva-req-h3-reference","eva-req-h3-30s-landscape"]) {
    const line = catalog.split("\n").find((l) => l.includes(`"id": "${id}"`));
    assert.ok(line && !line.includes('"unavailable": true'), id);
  }
});

test("503 model_not_found is definitive rejection (refund), other 5xx unknown", () => {
  assert.match(src, /status === 503 && \/model_not_found\|无可用渠道\//);
  assert.match(src, /status >= 400 && status < 500/);
});
