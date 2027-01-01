import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const bar = readFileSync("src/components/AuthBar.tsx", "utf8");
function extract(name, dependencies = {}) {
  const start = bar.indexOf("function " + name + "(");
  const end = bar.indexOf(name === "codeHint" ? "\n}" : "\n  }", start);
  return Function(...Object.keys(dependencies), stripTypeScriptTypes(bar.slice(start, end) + "\n}") + ";return " + name)(...Object.values(dependencies));
}

test("code entry distinguishes missing email, no request, acceptance, provider, queue and failure", () => {
  const hint = extract("codeHint");
  assert.equal(hint("  ", "provider"), "请输入注册邮箱和6位验证码");
  const email = "a@example.org";
  assert.match(hint(email, null), /请先提交注册/);
  assert.match(hint(email, "accepted"), /已受理，尚未确认/);
  assert.match(hint(email, "provider"), /邮件服务商已接收/);
  assert.match(hint(email, "queued"), /排队中/);
  assert.match(hint(email, "failed"), /重试/);
  assert.doesNotMatch(bar, /setInterval\(|倒计时|message.includes\("已交给邮件服务商"/);
  assert.match(bar, /15 分钟内有效.*垃圾箱.*60 秒.*每小时最多 3 封.*每天最多 6 封/);
});

test("editing or completing a QQ address clears code, messages and pending resend", () => {
  const pendingResend = { current: true };
  const values = {};
  const setters = Object.fromEntries(["Code", "Email", "Notice", "Error", "Delivery", "ResendChallenge"]
    .map(key => ["set" + key, value => values[key] = value]));
  extract("changeEmail", {pendingResend, ...setters})("a@example.org");
  assert.equal(pendingResend.current, false);
  assert.deepEqual(values, {Code:"", Email:"a@example.org", Notice:null, Error:null, Delivery:null, ResendChallenge:false});
  assert.match(bar, /changeEmail\(e.target.value\)/);
  assert.match(bar, /changeEmail\(.*@qq.com/);
  assert.match(bar, /onClick=\{resendVerify\} disabled=\{busy \|\| !email.trim\(\)/);
  assert.match(bar, /disabled=\{busy \|\| waitingForVerification \|\| !email.trim\(\)/);
});

test("registration accepts without asserting provider receipt", () => {
  const route = readFileSync("src/app/api/auth/register/route.ts", "utf8");
  assert.match(route, /delivery: "accepted"/);
  assert.doesNotMatch(route, /已发送/);
});

test("only an explicit provider response marks a resend as received", async () => {
  for (const [ok, delivery, expected] of [
    [true, "provider", "provider"], [true, undefined, null],
    [false, "queued", "queued"], [false, "failed", "failed"],
  ]) {
    const state = {};
    const setters = Object.fromEntries(["Delivery", "Notice", "Error", "Code", "Busy", "ResendChallenge", "TurnstileToken"]
      .map(key => ["set" + key, value => state[key] = value]));
    const fn = bar.slice(bar.indexOf("async function resendVerify"), bar.indexOf("useEffect", bar.indexOf("async function resendVerify")));
    const deps = {
      ...setters, tab: "code", busy: false, email: "a@example.org", user: null,
      siteKey: null, widgetId: {current: null},
      post: async () => ({res: {ok}, data: {delivery, message: "测试提示", error: "测试错误"}})
    };
    await Function(...Object.keys(deps), fn + ";return resendVerify()")(...Object.values(deps));
    assert.equal(state.Delivery, expected);
    assert.equal(state.Error, ok ? null : "测试错误");
    assert.equal(state.Busy, false);
    if (delivery === "provider") assert.equal(state.Code, "");
  }
});
