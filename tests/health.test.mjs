import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("health report maps database state to status", async () => {
  const lib = await read("src/lib/health.ts");
  assert.match(lib, /status: database \? "ok" : "degraded"/);
  assert.match(lib, /database: database \? "ok" : "unavailable"/);
  assert.match(lib, /report\.ok \? 200 : 503/);
});

test("health route is dynamic, uncached and supports HEAD", async () => {
  const route = await read("src/app/api/health/route.ts");
  assert.match(route, /dynamic = "force-dynamic"/);
  assert.match(route, /privateApi/);
  assert.match(route, /export const GET/);
  assert.match(route, /export const HEAD/);
  assert.match(route, /hasDatabase/);
  assert.doesNotMatch(route, /process\.env/);
});
