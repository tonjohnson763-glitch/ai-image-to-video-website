import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const catalog = readFileSync("src/lib/eva-catalog.ts", "utf8");
const models = readFileSync("src/lib/models.ts", "utf8");
const eva = readFileSync("src/lib/eva.ts", "utf8");

// GPT Wan3 降价方案 V2.0（2026-12-30）：进货价更新 + 每秒单价
// 先四舍五入到 0.1 积分再乘秒数。只改两条模型。
const RATES = {
  "eva-wan3-0-video": { "480P": 0.11, "720P": 0.21, "1080P": 0.42 },
  "eva-wan3-0-video-prime": { "480P": 0.16, "720P": 0.32, "1080P": 0.63 },
};
const PER_SEC = {
  "eva-wan3-0-video": { "480P": 2.0, "720P": 3.8, "1080P": 7.6 },
  "eva-wan3-0-video-prime": { "480P": 2.9, "720P": 5.8, "1080P": 11.3 },
};

test("wan3 catalog rates are the new purchase prices", () => {
  for (const [id, rates] of Object.entries(RATES)) {
    const block = catalog.split(`"id": "${id}"`)[1].split("},")[0];
    for (const [res, rate] of Object.entries(rates))
      assert.match(block, new RegExp(`"${res}": ${String(rate).replace(".", "\\.")}\\b`));
  }
  // 旧高系数进货价不得残留在这两条上
  assert.doesNotMatch(catalog, /0\.3971|0\.7943|1\.5886|0\.1987|0\.3974/);
});

test("wan3 per-second sale price rounds to 0.1 before multiplying", () => {
  for (const [id, rates] of Object.entries(RATES))
    for (const [res, rate] of Object.entries(rates))
      assert.equal(Math.round(rate * 180) / 10, PER_SEC[id][res], `${id} ${res}`);
  // 默认 720P: creditsPerSecond 3.8/5.8, credits5s 19.0/29.0
  assert.equal(PER_SEC["eva-wan3-0-video"]["720P"] * 5, 19.0);
  assert.equal(PER_SEC["eva-wan3-0-video-prime"]["720P"] * 5, 29.0);
  // 174 组无参考矩阵（2-30 整秒）: 单价×秒数精确到 0.1
  for (const perSec of Object.values(PER_SEC).flatMap(Object.values))
    for (let s = 2; s <= 30; s++)
      assert.equal(Math.round(perSec * 10) * s, Math.round(perSec * s * 10));
});

test("rounding is scoped to the two wan3 models in frontend and server", () => {
  for (const src of [models, eva]) {
    assert.match(src, /WAN3_PER_SECOND_ROUNDED = new Set\(\["eva-wan3-0-video", "eva-wan3-0-video-prime"\]\)/);
  }
  assert.match(models, /Math\.round\(rate \* 180\) \/ 10/);
  assert.match(eva, /unitTenths = Math\.round\(rate \* 180\)/);
  assert.match(eva, /creditsTenths = Math\.max\(1, unitTenths \* duration\)/);
});
