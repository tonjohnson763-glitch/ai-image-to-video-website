import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const a=readFileSync("src/components/AuthBar.tsx","utf8");
test("login resend loads Turnstile",()=>{assert.match(a,/resendChallenge/);assert.match(a,/pendingResend\.current = true/);assert.match(a,/loginChallenge \|\| resendChallenge/);});
