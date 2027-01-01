import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const a=readFileSync("src/components/AuthBar.tsx","utf8");
test("login resend loads Turnstile",()=>{assert.match(a,/resendChallenge/);assert.match(a,/pendingResend\.current = true/);assert.match(a,/loginChallenge \|\| resendChallenge/);});

import { stripTypeScriptTypes } from "node:module";
test("resend reports verification, limits and queue outcomes", async () => {
  const route = readFileSync("src/app/api/auth/resend-verification/route.ts","utf8");
  const auth = readFileSync("src/lib/auth.ts","utf8");
  const source = auth.slice(auth.indexOf("export async function resendVerification"),auth.indexOf("const CODE_THRESHOLDS"))
    + route.slice(route.indexOf("async function handlePOST"),route.indexOf("export const POST"));
  let calls = 0;
  for (const [state,status] of [["verified",200],["cooldown",429],["limited",429],["failed",503],["pending_no_key",503],["sent",200]]) {
    const handler = Function("findUserByEmail","issueTokenAndMail","NextResponse","getCurrentUser","normalizeEmail","isValidEmail","verifyTurnstile",
      stripTypeScriptTypes(source.replace("export ","")) + ";return handlePOST")(
      async()=>({email_verified_at:state==="verified"}),async()=>{calls++;return state},Response,async()=>null,x=>x,()=>true,()=>true);
    const res = await handler({json:async()=>({email:"a@example.org"})});
    assert.equal(res.status,status);
    if (state==="verified") {
      assert.equal(calls,0);
      assert.match((await res.json()).message,/已验证成功，无需再次发送/);
    }
  }
});
