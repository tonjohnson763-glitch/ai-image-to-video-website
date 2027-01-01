import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");

test("site-wide CSP baseline locks framing, base and objects only", () => {
  assert.match(config, /"Content-Security-Policy"/);
  assert.match(config, /frame-ancestors 'none'/);
  assert.match(config, /base-uri 'self'/);
  assert.match(config, /object-src 'none'/);
  // No script/style/img directives yet: Turnstile and media CDNs must not break.
  assert.doesNotMatch(config, /script-src|default-src/);
});
