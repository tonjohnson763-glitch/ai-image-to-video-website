import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const route = await readFile(new URL("../src/app/api/route.ts", import.meta.url), "utf8");

test("bare /api root answers the shared JSON 404 for every method", () => {
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
    assert.match(route, new RegExp(`export const ${method} = handler;`));
  }
  assert.match(route, /apiNotFoundBody\(\)/);
  assert.match(route, /status: API_NOT_FOUND_STATUS/);
  assert.match(route, /privateApi/);
  assert.match(route, /force-dynamic/);
});
