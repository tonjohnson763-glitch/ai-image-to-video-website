import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const catalog = read("../src/lib/eva-request-catalog.ts");
const eva = read("../src/lib/eva.ts");
const models = read("../src/lib/models.ts");
const home = read("../src/app/page.tsx");
const canvas = read("../src/app/canvas/page.tsx");
const mode = read("../src/app/api/mode/route.ts");
const generate = read("../src/app/api/generate/route.ts");

test("EVA按次目录: 42 models with per-resolution request prices", () => {
  assert.equal((catalog.match(/"upstream":/g) || []).length, 42);
  assert.match(catalog, /seedance-2-6-request-line-p[\s\S]*?"720P": 4\.8, "1080P": 7\.5, "4K": 15/);
  assert.match(catalog, /viduq4-preview[\s\S]*?"480P": 1.0, "720P": 1.0, "1080P": 1.0/);
});

test("EVA按次独立开关默认关, 独立密钥, 不与按秒互切", () => {
  assert.match(eva, /EVA_REQUEST_API_KEY/);
  assert.match(eva, /EVA_REQUEST_ENABLED === "true"/);
  assert.match(eva, /EVA_REQUEST_ADMISSION === "open"/);
  assert.match(eva, /evaRequestUnavailable/);
  assert.match(generate, /evaReq \? evaRequestUnavailable\(\) : evaUnavailable\(\)/);
  assert.match(generate, /evaRequestSpecOk/);
  assert.match(mode, /evaRequestOpen: evaRequestRealEnabled\(\)/);
  assert.match(mode, /evaRequestModels: EVA_REQUEST_MODELS\.map\(\(m\) => \(\{ \.\.\.m, enabled: evaRequestRealEnabled\(\) && access && evaVideoVerified\(m\.id\) && !evaRequestUpstreamUnavailable\(m\.id\) \}\)\)/);
});

test("EVA按次报价 x1.8 向上取整到0.1, 首页画布并列展示", () => {
  assert.match(models, /EVA_REQUEST_MODELS/);
  assert.match(models, /Math\.ceil\(price\*180/);
  assert.match(models, /billing: "request"/);
  assert.match(home, /EVA API 视频项目（按次 · 42 个）/);
  assert.match(home, /按次计费时长不加价/);
  assert.match(canvas, /EVA API 按次（未开放）/);
});
