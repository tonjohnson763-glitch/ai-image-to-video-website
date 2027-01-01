import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");

test("全站响应带 Permissions-Policy 且只禁用未使用的设备权限", () => {
  assert.match(config, /key: "Permissions-Policy"/);
  for (const feature of ["camera", "geolocation", "usb", "serial", "bluetooth", "midi", "magnetometer", "gyroscope", "accelerometer"]) {
    assert.ok(config.includes(`${feature}=()`), `missing ${feature}=()`);
  }
  // 音频/视频/剪贴板等在用能力不得被误关
  assert.doesNotMatch(config, /microphone=\(\)/);
  assert.doesNotMatch(config, /autoplay=\(\)/);
  assert.doesNotMatch(config, /fullscreen=\(\)/);
  assert.doesNotMatch(config, /clipboard-write=\(\)/);
});

test("不暴露 X-Powered-By 框架指纹", () => {
  assert.match(config, /poweredByHeader: false/);
});

test("既有安全响应头保持不变", () => {
  assert.match(config, /X-Content-Type-Options.*nosniff/);
  assert.match(config, /X-Frame-Options.*DENY/);
  assert.match(config, /Strict-Transport-Security/);
});

test("全站响应带 COOP 且保留弹窗回跳", () => {
  assert.match(config, /key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups"/);
});



