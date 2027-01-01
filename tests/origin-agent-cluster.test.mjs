import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");

test("site-wide Origin-Agent-Cluster isolation", () => {
  assert.match(config, /key: "Origin-Agent-Cluster", value: "\?1"/);
  assert.match(config, /key: "Cross-Origin-Opener-Policy"/);
});
