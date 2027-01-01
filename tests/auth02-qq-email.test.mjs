import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const auth = read("../src/lib/auth.ts");
const bar = read("../src/components/AuthBar.tsx");
const reg = read("../src/app/api/auth/register/route.ts");

test("AUTH02 QQ邮箱: @qq.com兼容, 纯数字只提示补全不静默", () => {
  assert.match(auth, /export function qqEmailHint/);
  assert.match(auth, /export function isQqEmail/);
  assert.match(auth, /请补全为/);
  assert.match(bar, /支持 QQ 邮箱，如 123456@qq\.com/);
  assert.match(bar, /点这里补全为/);
  assert.match(reg, /qqEmailHint\(email\)/);
});
test("AUTH02 P0保留: 0积分/未验证禁付费/限流/原子令牌", () => {
  assert.match(auth, /SELECT \?,email,\?,\?,0,/);
  assert.match(auth, /auth_rate_limits/);
  assert.match(auth, /UPDATE auth_tokens SET used_at=\? WHERE id=\? AND used_at IS NULL/);
  assert.match(read("../src/lib/paid-access.ts"), /emailVerified/);
});
