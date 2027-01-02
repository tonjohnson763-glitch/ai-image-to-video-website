import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const models = read("../src/lib/models.ts");
const home = read("../src/app/page.tsx");
const canvas = read("../src/app/canvas/page.tsx");

test("VIDEO02 计费分类: 按秒59+按Token11 / 按次分组跟随目录", () => {
  assert.match(models, /billing: "second" as const/);
  assert.match(models, /export type BillingMode = "second" \| "request"/);
  assert.match(models, /export function billingModeOf/);
  assert.match(models, /export function modelsForBilling/);
});

test("VIDEO02 首页开关: 按秒/按次切换弹出对应界面, 各记上次模型", () => {
  assert.match(home, />按秒生成</); assert.match(home, />按次生成</); assert.doesNotMatch(home, /◎ 视频生成/);
    assert.match(home, /billingMode === "second" && \(/);
  assert.match(home, /billingMode === "request" && \(/);
  assert.match(home, /lastModelByBilling/);
  assert.match(home, /视频模型（按秒 .*按 Token .*billing === "token"/);
  assert.match(home, /按次模型 \{requestModels\.length\} 个 \+ 其他模型/);
});

test("VIDEO02 画布开关: 视频节点按秒/按次过滤模型下拉", () => {
  assert.match(canvas, /按秒生成 · \$\{modelsForBilling\(catalog, "second"\)\.length\} 个/);
  assert.match(canvas, /按次生成 · \$\{modelsForBilling\(catalog, "request"\)\.length\} 个/);
  assert.match(canvas, /按秒计费/);
  assert.match(canvas, /按次计费/);
  assert.match(canvas, /billingMode\?: BillingMode/);
});

test("VIDEO04 分段按钮: 默认按秒Muse2, 全部已开放不置灰, 无视频生成下拉", () => {
  assert.match(home, /useState<BillingMode>\("second"\)/);
  assert.match(home, /useState\("v-muse-video-2"\)/);
  assert.doesNotMatch(home, /opacity-45 saturate-0|待核实/);
  assert.match(home, /role="tablist" aria-label="视频计费方式"/);
  assert.doesNotMatch(home, /togglePanel\("billing"\)/);
});
