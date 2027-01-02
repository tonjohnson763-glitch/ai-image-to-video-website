import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const { MJ_PROMPT_LIMIT, readableUpstreamError } = await import("../src/lib/upstream-error.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("MJ上限1024且服务端冻结前拦截", () => {
  assert.equal(MJ_PROMPT_LIMIT, 1024);
  const route = read("src/app/api/gen/image/route.ts");
  assert.match(route, /family === "midjourney" && prompt\.length > mjLimit/);
  assert.match(route, /midjourney-v7" \? 1010 : MJ_PROMPT_LIMIT/);
  assert.match(route, /MJ_PROMPT_TOO_LONG/);
  assert.ok(route.indexOf("MJ_PROMPT_LIMIT") < route.indexOf("INSERT INTO eva_calls"));
});
test("前端选MJ提示上限并拦截", () => {
  const page = read("src/app/image/page.tsx");
  assert.match(page, /Midjourney 上限 1024 字/);
  assert.match(page, /prompt\.trim\(\)\.length > 1024/);
});
test("上游失败可读原因透传且不带req id", () => {
  assert.match(readableUpstreamError("image_undelivered:mj_submit_http_403:permission_denied 服务异常，请稍后重试 req=abc123"), /服务异常，请稍后重试/);
  assert.match(readableUpstreamError("mj82_submit_http_400:prompt must be at most 1024 characters"), /最多1024字/);
  assert.doesNotMatch(readableUpstreamError("x req=secret-id Bearer sk-abcdef123456"), /secret-id|sk-/);
  const status = read("src/app/api/image/status/[id]/route.ts");
  assert.match(status, /readableUpstreamError\(row\?\.error/);
});
