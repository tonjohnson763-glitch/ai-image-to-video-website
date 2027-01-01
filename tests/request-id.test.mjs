import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const lib = readFileSync(new URL("../src/lib/request-id.ts", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../src/proxy.ts", import.meta.url), "utf8");

test("request id header and safe pattern", () => {
  assert.match(lib, /REQUEST_ID_HEADER = "x-request-id"/);
  assert.match(lib, /\[A-Za-z0-9\._-\]\{8,128\}/);
  assert.match(lib, /crypto\.randomUUID\(\)/);
});

test("proxy injects id into request and response for api only", () => {
  assert.match(proxy, /export function proxy/);
  assert.match(proxy, /headers\.set\(REQUEST_ID_HEADER, requestId\)/);
  assert.match(proxy, /response\.headers\.set\(REQUEST_ID_HEADER, requestId\)/);
  assert.match(proxy, /matcher: "\/api\/:path\*"/);
});
