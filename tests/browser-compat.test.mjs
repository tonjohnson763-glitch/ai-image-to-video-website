import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detectInAppBrowser, splitSseBuffer, supportsStreamBody, safeStorage } from "../src/lib/browser-compat.ts";

const globals = readFileSync("src/app/globals.css", "utf8");
const layout = readFileSync("src/app/layout.tsx", "utf8");

test("in-app browser detection", () => {
  assert.equal(detectInAppBrowser("Mozilla MicroMessenger/8.0"), "wechat");
  assert.equal(detectInAppBrowser("Mozilla Mobile QQ/9.0"), "qq");
  assert.equal(detectInAppBrowser("Mozilla MQQBrowser/13.2"), null);
  assert.equal(detectInAppBrowser("aweme_1.0"), "douyin");
  assert.equal(detectInAppBrowser("Mozilla Chrome/120 Safari"), null);
});
test("SSE buffer handles CRLF and partial events", () => {
  const [events, rest] = splitSseBuffer('data: {"a":1}\r\n\r\ndata: {"b"');
  assert.deepEqual(events, ['data: {"a":1}']);
  assert.equal(rest, 'data: {"b"');
});
test("stream body guard and storage fallback", () => {
  assert.equal(supportsStreamBody(null), false);
  assert.equal(supportsStreamBody({ getReader: () => {} }), true);
  safeStorage.set("kl-test", "v");
  assert.equal(safeStorage.get("kl-test"), "v");
  safeStorage.remove("kl-test");
  assert.equal(safeStorage.get("kl-test"), null);
});
test("global compat layer present", () => {
  for (const token of ["-webkit-text-size-adjust", "100dvh", "safe-area-inset-left", "touch-action: manipulation", "min-height: 44px", "-webkit-backdrop-filter"])
    assert.ok(globals.includes(token), token);
  assert.ok(layout.includes("viewportFit"));
  assert.ok(layout.includes("InAppBrowserHint"));
});
test("page-enter animation keeps fixed bars in viewport", () => {
  const keyframes = globals.match(/@keyframes hm-page-in \{[^}]*\}[^}]*\}/)?.[0] ?? "";
  assert.ok(keyframes.length > 0);
  assert.ok(!keyframes.includes("transform"), "hm-page-in must not retain transform on main");
});
