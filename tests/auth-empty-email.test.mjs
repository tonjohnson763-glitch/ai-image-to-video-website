import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync("src/components/AuthBar.tsx", "utf8");

test("manual code entry does not claim a code has been sent", () => {
  assert.match(source, /codeSentEmail && codeSentEmail === email\.trim\(\)\.toLowerCase\(\)/);
  assert.match(source, /请填写已提交注册的邮箱/);
});

for (const handler of ["submit", "resendVerify"]) {
  test(`${handler} rejects blank email before verification or network activity`, async () => {
    const start = source.indexOf(`async function ${handler}()`);
    const fn = source.slice(start, source.indexOf("\n  }", start) + 4);
    for (const email of ["", "   "]) {
      for (const waitingForVerification of [true, false]) {
        let notice = "旧提示";
        let error;
        const run = Function("email", "waitingForVerification", "setNotice", "setError",
          `const busy = false, user = null; ${fn}; return ${handler};`);
        await run(email, waitingForVerification, value => notice = value, value => error = value)();
        assert.equal(notice, null);
        assert.equal(error, "请先填写邮箱");
      }
    }
  });
}
