import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error", "./money", "./first-last-frame"].includes(name) ? name + ".ts" : name, ctx);
}});
const fl = await import("../src/lib/first-last-frame.ts");
const eva = await import("../src/lib/eva.ts");
const models = await import("../src/lib/models.ts");
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const home = read("../src/app/page.tsx");
const canvas = read("../src/app/canvas/page.tsx");
const image = read("../src/app/image/page.tsx");
const route = read("../src/app/api/generate/route.ts");

test("首尾帧支持判定以EVA描述为准：支持与不支持样本", () => {
  for (const up of ["seedance-2-6-request-line-p", "happywan", "kling-4.5-preview-A",
    "muse-video-v2-720p", "veo3.1-lite", "grok-imagine-video-1.5", "h3-keyframes",
    "seedance-2-0-second-line-v", "wan3.0-video"])
    assert.equal(fl.supportsFirstLastFrame(up), true, up);
  for (const up of ["muse-video-2.0", "pixverse-v7", "magi-2", "o-magi-2",
    "seedance-2-6-flash-request-line-d", "happywan-request-line-p", "muse-video-2"])
    assert.equal(fl.supportsFirstLastFrame(up), false, up);
  assert.equal(fl.FIRST_LAST_FRAME_UPSTREAMS.size, 62);
});

test("单传尾帧拒绝，独立尾帧模型放行，不支持模型带尾帧拒绝", () => {
  assert.match(fl.firstLastFrameError("happywan", false, true), /不能只传尾帧/);
  assert.equal(fl.firstLastFrameError("kling-4.5-preview-A", false, true), null);
  assert.match(fl.firstLastFrameError("pixverse-v7", true, true), /不支持首尾帧/);
  assert.equal(fl.firstLastFrameError("happywan", true, true), null);
  assert.equal(fl.firstLastFrameError("pixverse-v7", true, false), null);
});

test("提交体双图走 first_frame/last_frame 且与参考素材互斥", () => {
  const input = { prompt: "p", imageBase64: "AAAA", imageMime: "image/png",
    imageUrl: "https://keylife.cyou/api/frame/x?token=t",
    lastImageUrl: "https://keylife.cyou/api/frame/x?token=t&which=last",
    resolution: "720P", duration: 5, aspect: "9:16" };
  for (const up of ["seedance-2-6-second-line-v", "seedance-2-5-second-line-l", "kling-4.5-preview-A", "happywan"]) {
    const b = eva.evaVideoBody(input, up);
    assert.equal(b.first_frame, input.imageUrl, up);
    assert.equal(b.last_frame, input.lastImageUrl, up);
    assert.equal(b.reference_images, undefined, up);
    assert.equal(b.reference_assets, undefined, up);
    assert.equal(b.first_frame_image, undefined, up);
  }
  const noLast = eva.evaVideoBody({ ...input, lastImageUrl: undefined }, "happywan");
  assert.equal(noLast.last_frame, undefined);
});

test("目录标注 supportsFirstLastFrame 与描述文案", () => {
  const sup = models.ALL_VIDEO_MODELS.filter((m) => m.supportsFirstLastFrame);
  assert.equal(sup.length, 62);
  assert.ok(sup.every((m) => m.desc.includes("支持首尾帧双图输入")));
  const muse2 = models.ALL_VIDEO_MODELS.find((m) => m.id === "eva-muse-video-2");
  assert.equal(muse2.supportsFirstLastFrame, false);
});

test("前端双图位仅支持模型显示，服务端校验尾帧", () => {
  assert.match(home, /flSupported && \(/);
  assert.match(home, /支持首尾帧双图输入/);
  assert.match(home, /上传尾帧图/);
  assert.match(home, /form\.append\("lastImage", lastImageFile\)/);
  assert.match(route, /firstLastFrameError\(upstream, true, true\)/);
  assert.match(canvas, /lastImage/);
  assert.match(canvas, /supportsFirstLastFrame/);
});

test("视频结果在线观看：内嵌播放器控件+放大播放；图片大图+灯箱", () => {
  assert.match(home, /<video src=\{videoUrl\} controls loop playsInline/);
  assert.match(home, /<video src=\{videoUrl\} controls autoPlay muted loop playsInline/);
  assert.match(home, /▶ 放大播放/);
  assert.match(image, /max-h-\[80vh\]/);
  assert.match(image, /点击放大预览/);
  assert.match(image, /<Lightbox media=\{preview\}/);
});
