import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { adminOriginAllowed } = await import("../src/lib/admin-origin.ts");
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("香港节点后台 origin 通过来源校验", () => {
  // nginx 反代后 Host=keylife.cyou、Origin=https://hk.keylife.cyou
  assert.equal(adminOriginAllowed("keylife.cyou", "https://hk.keylife.cyou"), true);
  assert.equal(adminOriginAllowed("keylife.cyou", "https://keylife.cyou"), true);
  assert.equal(adminOriginAllowed("hk.keylife.cyou", "https://hk.keylife.cyou"), true);
  assert.equal(adminOriginAllowed("hk.keylife.cyou", "https://keylife.cyou"), true);
});

test("陌生 origin 仍被拒绝", () => {
  assert.equal(adminOriginAllowed("keylife.cyou", "https://evil.example.com"), false);
  assert.equal(adminOriginAllowed("keylife.cyou", "https://keylife.cyou.evil.com"), false);
  assert.equal(adminOriginAllowed("keylife.cyou", "http://keylife.cyou"), false);
  assert.equal(adminOriginAllowed("keylife.cyou", "http://hk.keylife.cyou"), false);
  assert.equal(adminOriginAllowed("keylife.cyou", null), false);
  assert.equal(adminOriginAllowed("other.example.com", "https://hk.keylife.cyou"), false);
});

test("localhost 开发逻辑保留", () => {
  assert.equal(adminOriginAllowed("localhost:3000", "http://localhost:3000"), true);
  assert.equal(adminOriginAllowed("127.0.0.1:8787", "http://127.0.0.1:8787"), true);
  assert.equal(adminOriginAllowed("localhost:3000", "https://hk.keylife.cyou"), false);
});

test("后台路由使用白名单校验", () => {
  const route = read("src/app/api/admin/route.ts");
  assert.match(route, /adminOriginAllowed\(host, origin\)/);
  assert.doesNotMatch(route, /origin !== expected/);
  const worker = read("worker.js");
  assert.match(worker, /adminOriginAllowed\(url\.host, request\.headers\.get\("origin"\)\)/);
  assert.doesNotMatch(worker, /headers\.get\("origin"\) !== url\.origin/);
  assert.match(read("wrangler.jsonc"), /"ADMIN_USERS_MODE": "write"/);
});
