import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const lib = readFileSync(new URL("../src/lib/server-time.ts", import.meta.url), "utf8");
const route = readFileSync(new URL("../src/app/api/time/route.ts", import.meta.url), "utf8");

test("server time report exposes epochMs and iso", () => {
  assert.match(lib, /epochMs: now\.getTime\(\)/);
  assert.match(lib, /iso: now\.toISOString\(\)/);
});

test("time route is GET/HEAD, dynamic and uncached", () => {
  assert.match(route, /export const GET = privateApi/);
  assert.match(route, /export const HEAD = privateApi/);
  assert.match(route, /force-dynamic/);
});
