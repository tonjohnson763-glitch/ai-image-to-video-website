import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const bar = readFileSync("src/components/AuthBar.tsx", "utf8");
test("code entry without email does not claim a code was sent", () => {
  assert.match(bar, /请先填写邮箱，再输入验证码完成注册/);
  assert.match(bar, /codeSentEmail && codeSentEmail === email\.trim\(\)\.toLowerCase\(\)/);
  assert.match(bar, /请填写已提交注册的邮箱，并输入邮箱中的 6 位验证码/);
  assert.doesNotMatch(bar, /tab === "code"\s*\?\s*"验证码已发送到邮箱/);
});
test("sent state is set only after register or confirmed resend", () => {
  assert.match(bar, /setCodeSentEmail\(email\.trim\(\)\.toLowerCase\(\)\)/);
  assert.match(bar, /data\.message\.includes\("已交给邮件服务商"\)/);
});
