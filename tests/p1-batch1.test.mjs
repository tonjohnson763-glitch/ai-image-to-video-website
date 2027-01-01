import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const image = read("src/app/image/page.tsx");
const language = read("src/app/language/page.tsx");
const canvas = read("src/app/canvas/page.tsx");
const auth = read("src/lib/auth.ts");
const mail = read("src/lib/mail.ts");
const db = read("src/lib/db.ts");
const authBar = read("src/components/AuthBar.tsx");
const resend = read("src/app/api/auth/resend-verification/route.ts");

test("P1-1 image page has no upscale button calling the disabled route", () => {
  assert.doesNotMatch(image, /\/api\/image\/upscale/);
  assert.doesNotMatch(image, /onClick=\{\(\) => upscale/);
  assert.match(image, /downloadHref\(task\.id, i\)/);
});

test("P1-2 browser data is keyed per account with a guest key", () => {
  const helper = read("src/lib/user-storage.ts");
  assert.match(helper, /userId \? userId : "guest"/);
  for (const page of [image, language, canvas]) {
    assert.match(page, /userStorageKey\(/);
  }
  for (const page of [language, canvas]) assert.match(page, /loadedFor/);
  assert.match(image, /epoch\.current\+\+/); // image page isolates via epoch guard
  assert.match(image, /userStorageKey\(KEY, userId\)/);
  assert.match(language, /userStorageKey\(SESSIONS_KEY, userId\)/); // V2 sessions, per-account
  assert.match(canvas, /userStorageKey\(CANVAS_KEY, userId\)/);
  // No fixed-key writes remain for the isolated stores.
  assert.doesNotMatch(canvas, /localStorage\.setItem\(CANVAS_KEY,/);
  assert.doesNotMatch(image, /localStorage\.setItem\(KEY,/);
});

test("P1-3 token consume and account update are one guarded batch", () => {
  assert.match(auth, /consumeTokenAndApply/);
  assert.match(auth, /runBatch\(db, statements\)/);
  assert.match(auth, /batchChanges\(results\[0\]\) !== 1/);
  assert.match(auth, /consumedGuard/);
  assert.match(db, /export async function runBatch/);
  assert.match(db, /BEGIN/);
  // Old non-atomic paths are gone.
  assert.doesNotMatch(auth, /await consumeToken\(/);
  assert.doesNotMatch(auth, /\.run\(\)\.catch\(\(\) => \{\}\);\n  return \{ ok: true \};/);
});

test("P1-3 mail body with the link is wiped on successful send", () => {
  const wipes = mail.match(/body_text=CASE WHEN \? THEN '' ELSE body_text END/g) ?? [];
  assert.equal(wipes.length, 1); // shared markJob for enqueueMail + retryPendingMail
});

test("P1-4 Turnstile widget is fresh on reopen; own-address resend exempt", () => {
  assert.match(authBar, /widgetId\.current = null;\s*\n\s*setTurnstileToken\(""\);/);
  assert.match(authBar, /turnstile\.remove/);
  assert.match(resend, /getCurrentUser/);
  assert.match(resend, /ownAddress \|\| \(await verifyTurnstile/);
});
