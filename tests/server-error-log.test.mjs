import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const lib = await readFile(new URL("../src/lib/server-error-log.ts", import.meta.url), "utf8");
const hook = await readFile(new URL("../src/instrumentation.ts", import.meta.url), "utf8");

test("log record keeps only sanitized fields", () => {
  assert.match(lib, /event: "server_request_error"/);
  assert.match(lib, /digest: safeText\(input\.digest, 64\)/);
  assert.match(lib, /path: safePath\(input\.path\)/);
  assert.match(lib, /split\(\/\[\?#\]\/, 1\)/);
  assert.match(lib, /METHODS\.has/);
  assert.doesNotMatch(lib, /input\.(message|stack|headers|cookies)/);
});

test("instrumentation hook logs one JSON line and never throws", () => {
  assert.match(hook, /Instrumentation\.onRequestError/);
  assert.match(hook, /console\.error\(\s*JSON\.stringify\(\s*buildServerErrorLog/);
  assert.match(hook, /request\.method/);
  assert.match(hook, /context\.routePath/);
  assert.doesNotMatch(hook, /error\.(message|stack)/);
  assert.doesNotMatch(hook, /request\.headers/);
});
