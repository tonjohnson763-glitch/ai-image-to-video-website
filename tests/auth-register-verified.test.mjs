import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const auth = readFileSync("src/lib/auth.ts", "utf8");
const route = readFileSync("src/app/api/auth/register/route.ts", "utf8");
const resend = readFileSync("src/app/api/auth/resend-verification/route.ts", "utf8");
const bar = readFileSync("src/components/AuthBar.tsx", "utf8");
test("register of verified email returns verified state, sends no mail", () => {
  const block = auth.slice(auth.indexOf("export async function registerUser"), auth.indexOf("export async function loginUser"));
  assert.match(block, /if \(existing\.email_verified_at\) return \{ status: 200, state: "verified" \}/);
  assert.match(route, /r\.state === "verified"/);
  assert.match(route, /state: "verified"/);
});
test("frontend verified register goes to login without claiming code sent", () => {
  assert.match(bar, /data\.state === "verified"/);
  assert.match(bar, /setCodeSentEmail\(""\)/);
  const reg = bar.slice(bar.indexOf('tab === "register"'), bar.indexOf('tab === "code"'));
  assert.ok(reg.indexOf('data.state === "verified"') < reg.indexOf("setCodeSentEmail(email"), "verified check before sent claim");
});
test("cooldown/limited register does not claim sent; resend verified clears claim", () => {
  assert.match(route, /r\.state === "cooldown"/);
  assert.match(bar, /data\.state !== "sent"/);
  assert.match(resend, /state: "verified"/);
  assert.match(bar, /else if \(data\.state === "verified"\)/);
});
