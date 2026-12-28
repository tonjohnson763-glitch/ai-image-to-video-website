import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const home = readFileSync("src/app/page.tsx", "utf8");
const presets = readFileSync("src/lib/presets.ts", "utf8");
test("视频页默认不指定运镜，不自动拼缓慢推进", () => {
  assert.match(home, /useState\("不指定运镜"\)/);
  assert.doesNotMatch(home, /CAMERA_MOTIONS\[1\]/);
  assert.match(presets, /\{ name: "不指定运镜", suffix: "" \}/);
  // 用户主动选缓慢推进仍可用
  assert.match(presets, /缓慢推进/);
});
