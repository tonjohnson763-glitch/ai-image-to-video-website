import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const lib = readFileSync(new URL("../src/lib/app-version.ts", import.meta.url), "utf8");
const route = readFileSync(new URL("../src/app/api/version/route.ts", import.meta.url), "utf8");

test("version report only exposes a sanitized version", () => {
  assert.match(lib, /SAFE_VERSION/);
  assert.match(lib, /"unknown"/);
  assert.match(lib, /service: "keylife"/);
  assert.doesNotMatch(lib, /process\.env/);
});

test("version route is GET/HEAD, dynamic and uncached", () => {
  assert.match(route, /export const GET = privateApi/);
  assert.match(route, /export const HEAD = privateApi/);
  assert.match(route, /force-dynamic/);
  assert.match(route, /NEXT_PUBLIC_APP_VERSION/);
});
