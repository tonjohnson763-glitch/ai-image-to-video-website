import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const auth = readFileSync("src/lib/auth.ts", "utf8");
const route = readFileSync("src/app/api/auth/delete-account/route.ts", "utf8");
const bar = readFileSync("src/components/AuthBar.tsx", "utf8");
test("delete account verifies password, blocks frozen credits, keeps audit", () => {
  const block = auth.slice(auth.indexOf("export async function deleteAccount"), auth.indexOf("// ---------- 会话"));
  assert.match(block, /密码错误，未注销/);
  assert.match(block, /frozen.*> 0/);
  assert.match(block, /INSERT INTO admin_audit/);
  assert.match(block, /delete_account/);
  assert.doesNotMatch(block, /DELETE FROM credit_ledger|DELETE FROM admin_audit/);
});
test("delete account removes personal data and anonymizes user", () => {
  const block = auth.slice(auth.indexOf("export async function deleteAccount"), auth.indexOf("// ---------- 会话"));
  for (const t of ["sessions","auth_tokens","canvas_projects","generation_tasks","image_tasks","mail_jobs"])
    assert.match(block, new RegExp(`DELETE FROM ${t}`));
  assert.match(block, /deleted-\$\{row\.id\}@deleted\.invalid/);
  assert.match(block, /credits=0, frozen=0/);
  assert.match(block, /disabled=1/);
});
test("route requires login and clears cookie; menu has double confirm", () => {
  assert.match(route, /getCurrentUser/);
  assert.match(route, /clearCookieHeader/);
  assert.match(bar, /注销账号/);
  assert.equal((bar.match(/window\.confirm/g) || []).length >= 2, true);
  assert.match(bar, /\/api\/auth\/delete-account/);
});
