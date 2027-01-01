import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync(
  new URL("../src/app/.well-known/change-password/route.ts", import.meta.url),
  "utf8",
);

test("change-password redirects to reset page with 303", () => {
  assert.match(route, /new URL\("\/auth\/reset", request\.url\), 303/);
  assert.match(route, /export function GET/);
  assert.match(route, /export function HEAD/);
});
