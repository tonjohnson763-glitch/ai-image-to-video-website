import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");

test("Permissions-Policy opts out of ad tracking APIs", () => {
  for (const feature of [
    "browsing-topics=()",
    "interest-cohort=()",
    "attribution-reporting=()",
    "join-ad-interest-group=()",
    "run-ad-auction=()",
    "private-state-token-issuance=()",
    "private-state-token-redemption=()",
  ]) {
    assert.ok(config.includes(feature), feature);
  }
  // In-use capabilities stay enabled.
  assert.doesNotMatch(config, /microphone=\(\)|autoplay=\(\)|fullscreen=\(\)|clipboard-write=\(\)/);
});
