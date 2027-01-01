import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lib = readFileSync(new URL("../src/lib/client-error-log.ts", import.meta.url), "utf8");
const entry = readFileSync(new URL("../src/instrumentation-client.ts", import.meta.url), "utf8");

test("client error log is sanitized", () => {
  assert.match(lib, /event: "client_error"/);
  assert.match(lib, /SAFE_NAME/);
  assert.match(lib, /split\(\/\[\?#\]\/\)/);
  assert.doesNotMatch(lib, /\.message|\.stack/);
});

test("client entry listens with a cap and no network", () => {
  assert.match(entry, /addEventListener\("error"/);
  assert.match(entry, /addEventListener\("unhandledrejection"/);
  assert.match(entry, /reported >= 20/);
  assert.doesNotMatch(entry, /fetch\(|sendBeacon/);
});
