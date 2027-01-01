import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const home = read("../src/app/page.tsx");

test("VIDEO03 即梦问候区: 你好想创作什么 + 三张模板卡试一试", () => {
  assert.match(home, /你好，想创作什么？/);
  assert.match(home, /日系青春短片/);
  assert.match(home, /高燃汉堡宣传视频/);
  assert.match(home, /时尚换装快切短片/);
  assert.match(home, /试一试/);
});

test("VIDEO03 创作坞控件行: 视频生成/模型/参考/比例分辨率/数量/时长/效果预设/@/积分/提交", () => {
  assert.match(home, />按秒生成</); assert.match(home, />按次生成</);
  assert.match(home, /搜索模型/);
  assert.match(home, /全能参考/);
  assert.match(home, /首尾帧/);
  assert.match(home, /智能多帧/);
  assert.match(home, /智能编辑/);
  assert.match(home, /超长视频/);
  assert.match(home, /视频复刻/);
  assert.match(home, /画面比例/);
  assert.match(home, /分辨率/);
  assert.match(home, /选择生成数量/);
  assert.match(home, /选择视频生成时长/);
  assert.match(home, /效果预设/);
  assert.match(home, /插入参考标记/);
  assert.match(home, /aria-label="生成视频"/);
});

test("VIDEO03 效果预设: 配色/风格/运镜三页签与色调预设", () => {
  assert.match(home, /"配色" \| "风格" \| "运镜"/);
  assert.match(home, /日系清新色调/);
  assert.match(home, /雾蓝米白色调/);
  assert.match(home, /复古糖果色调/);
  assert.match(home, /暖黄灰褐色调/);
  assert.match(home, /冷青琥珀色调/);
  assert.match(home, /南法假日色调/);
  assert.match(home, /CAMERA_MOTIONS\.map/);
});

test("VIDEO03 保留计费与报价: 按秒/按次开关、清晰度积分、数量总价", () => {
  assert.match(home, />按秒生成</); assert.match(home, />按次生成</); assert.doesNotMatch(home, /◎ 视频生成/);
    assert.match(home, /resolutionOptions\(catalog, modelId, duration\)/);
  assert.match(home, /const totalQuote/);
  assert.match(home, /videoBatch\(count,/);
});
