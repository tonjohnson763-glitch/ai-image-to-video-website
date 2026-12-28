import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("src/app/page.tsx", "utf8");
const image = readFileSync("src/app/image/page.tsx", "utf8");
const language = readFileSync("src/app/language/page.tsx", "utf8");
const canvas = readFileSync("src/app/canvas/page.tsx", "utf8");
const auth = readFileSync("src/components/AuthBar.tsx", "utf8");

test("auth modal can be opened from any control", () => {
  assert.match(auth, /keylife:open-auth/);
  assert.match(auth, /export function openAuth/);
});

test("every main page has a login entry", () => {
  for (const src of [page, image, language, canvas]) assert.match(src, /<AuthBar/);
});

test("generate buttons are not dead when logged out", () => {
  assert.doesNotMatch(page, /disabled=\{generating \|\| !selectedEnabled\}/);
  assert.match(page, /openAuth\("login"\)/);
  assert.match(image, /r\.status === 401[\s\S]{0,120}openAuth/);
  assert.match(language, /r\.status === 401[\s\S]{0,160}openAuth/);
});

test("homepage controls produce visible effects", () => {
  assert.match(page, /删除参考图/);
  assert.match(page, /参考 · \{referenceMode\}/);
  assert.match(page, /openPanel === "at"/);
  assert.match(page, /确定 · \{duration\} 秒/);
  assert.doesNotMatch(page, /@视频1 的动作，音色参考 @音频1/);
});

test("canvas director and editor are real panels, not placeholders", () => {
  assert.doesNotMatch(canvas, /敬请期待/);
  assert.match(canvas, /导演台 · 镜头调度/);
  assert.match(canvas, /剪辑器 · 片段预览/);
  assert.match(canvas, /复制剪辑参数/);
});
