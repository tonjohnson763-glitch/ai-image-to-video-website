import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const mode = readFileSync(new URL("../src/app/api/mode/route.ts", import.meta.url), "utf8");

test("mode snapshot is cached in-isolate for 30s", () => {
  assert.match(mode, /SNAPSHOT_TTL_MS = 30_000/);
  assert.match(mode, /snapshotCache/);
});

test("mode D1 queries run in parallel on a cache miss", () => {
  assert.match(mode, /Promise\.all\(\[/);
  assert.match(mode, /eva_test_limits/);
  assert.match(mode, /model_prices WHERE duration=5/);
});

test("per-user access is computed per request, never cached", () => {
  assert.match(mode, /const user = await getCurrentUser\(req\)/);
  assert.match(mode, /const access = paidAccessAllowed\(user\)/);
  assert.doesNotMatch(mode, /snapshotCache = \{[^}]*access/);
});
