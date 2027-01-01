import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const lib = await readFile(new URL("../src/lib/api-not-found.ts", import.meta.url), "utf8");
const route = await readFile(
  new URL("../src/app/api/[...path]/route.ts", import.meta.url),
  "utf8",
);

test("api not-found body is a stable JSON shape", () => {
  assert.match(lib, /API_NOT_FOUND_STATUS = 404/);
  assert.match(lib, /ok: false/);
  assert.match(lib, /接口不存在/);
  assert.match(lib, /code: "not_found"/);
});

test("catch-all route covers every method without caching", () => {
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
    assert.match(route, new RegExp(`export const ${method} = handler;`));
  }
  assert.match(route, /privateApi/);
  assert.match(route, /force-dynamic/);
  assert.match(route, /NextResponse\.json\(apiNotFoundBody\(\), \{ status: API_NOT_FOUND_STATUS \}\)/);
});
