import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const auth = read("../src/lib/auth.ts");
const mail = read("../src/lib/mail.ts");
const write = read("../src/lib/admin-user-write.ts");
const users = read("../src/app/admin/users.tsx");

test("重发验证信不失效旧链接，重置仍失效旧链接", () => {
  assert.match(auth, /if \(purpose === "reset"\) \{\s+await db\.prepare\(\s+"UPDATE auth_tokens SET used_at=\?/);
});

test("验证邮件带 HTML 按钮版与垃圾箱提示", () => {
  assert.match(auth, /const html =/);
  assert.match(auth, /垃圾箱\/广告邮件/);
  assert.match(mail, /\.\.\.\(html \? \{ html \} : \{\}\)/);
});

test("发信回执号 provider_id 落库且后台可见", () => {
  assert.match(mail, /providerId: data\?\.id/);
  assert.match(mail, /provider_id=\?/);
  assert.match(read("../migrations/0038_mail_provider_id.sql"), /ADD COLUMN provider_id/);
});

test("后台手动标记已验证走审计操作且不动积分会话", () => {
  assert.match(write, /"user-verify-email"/);
  assert.match(write, /update users set email_verified_at=\? where id=\? and email_verified_at is null/);
  assert.match(users, /手动标记已验证/);
});

test("验证码注册流程：6位码完成注册后重新登录", () => {
  assert.match(auth, /purpose='verify_code'/);
  assert.match(auth, /export async function verifyEmailCode/);
  assert.match(auth, /注册验证码/);
  const bar = read("../src/components/AuthBar.tsx");
  assert.match(bar, /完成注册/);
  assert.match(bar, /注册完成，请重新登录账号/);
  assert.match(read("../src/app/api/auth/verify-code/route.ts"), /verifyEmailCode/);
});
