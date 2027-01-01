import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const proxy = readFileSync(new URL("../src/proxy.ts", import.meta.url), "utf8");

test("api responses carry CORP same-origin", () => {
  assert.match(
    proxy,
    /response\.headers\.set\("Cross-Origin-Resource-Policy", "same-origin"\)/,
  );
  assert.match(proxy, /matcher: "\/api\/:path\*"/);
});
