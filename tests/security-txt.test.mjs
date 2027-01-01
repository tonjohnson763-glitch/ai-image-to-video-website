import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const lib = readFileSync(new URL("../src/lib/security-txt.ts", import.meta.url), "utf8");
const route = readFileSync(
  new URL("../src/app/.well-known/security.txt/route.ts", import.meta.url),
  "utf8",
);

test("security.txt 含 RFC 9116 必填字段且不写个人邮箱", () => {
  assert.match(lib, /Contact: \$\{SECURITY_TXT_CONTACT\}/);
  assert.match(lib, /ai-image-to-video-website\/issues/);
  assert.match(lib, /Expires: \$\{expires\.toISOString\(\)\}/);
  assert.match(lib, /365 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(lib, /Preferred-Languages: zh, en/);
  assert.match(lib, /Canonical: \$\{SECURITY_TXT_CANONICAL\}/);
  assert.match(lib, /https:\/\/keylife\.cyou\/\.well-known\/security\.txt/);
  assert.doesNotMatch(lib, /mailto:/);
});

test("路由以 text/plain 返回且支持 HEAD 与日级缓存", () => {
  assert.match(route, /buildSecurityTxt\(\)/);
  assert.match(route, /text\/plain; charset=utf-8/);
  assert.match(route, /export function GET/);
  assert.match(route, /export function HEAD/);
  assert.match(route, /revalidate = 86400/);
});
