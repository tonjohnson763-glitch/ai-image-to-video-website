import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const home = read("../src/app/page.tsx");
const canvas = read("../src/app/canvas/page.tsx");
const language = read("../src/app/language/page.tsx");

test("视频页首屏创作坞在模板卡之前，桌面左操作右预览", () => {
  assert.ok(home.indexOf('id="prompt-input"') < home.indexOf("你好，想创作什么？"));
  assert.match(home, /lg:grid-cols-\[minmax\(0,1fr\)_400px\]/);
  assert.match(home, /aria-label="预览与规格"/);
  assert.match(home, /lg:sticky lg:top-20/);
});

test("视频页手机单手：底部常驻生成栏避开导航与安全区", () => {
  assert.match(home, /bottom-\[calc\(68px\+env\(safe-area-inset-bottom\)\)\]/);
  assert.match(home, /生成视频 · \$\{totalQuote\} 积分/);
  assert.match(home, /\{prompt\.length\} \/ 5000/);
  assert.doesNotMatch(home, /\{prompt\.length\} \/ 500(?!\d)/);
});

test("视频页保留95模型按秒按次、参考图、删除灯箱与计费", () => {
  for (const s of [">按秒生成<", ">按次生成<", "搜索模型", "上传参考图片", "删除参考图",
    "▶ 放大播放", "videoBatch(count,", "const totalQuote", "模型限制："])
    assert.ok(home.includes(s), s);
});

test("画布不与全局底栏重叠，手机底部面板与工具栏完整", () => {
  assert.match(canvas, /h-\[calc\(100dvh-60px-env\(safe-area-inset-bottom\)\)\]/);
  assert.match(canvas, /max-h-\[72dvh\]/);
  assert.match(canvas, /aria-label="画布工具"/);
  for (const s of ['label: "导演台"', 'label: "剪辑器"', 'aria-label="添加节点"', "单指拖动画布"])
    assert.ok(canvas.includes(s), s);
});

test("画布节点触控与生成保留", () => {
  assert.match(canvas, /h-7 w-7 rounded-full/);
  for (const s of ["generateVideo(node)", "generateImage(node)", "按秒生成", "按次生成", "导演台 · 镜头调度", "剪辑器 · 片段预览"])
    assert.ok(canvas.includes(s), s);
});

test("语言页小打磨：触控44px与Esc关闭，模型仍在输入框内", () => {
  assert.doesNotMatch(language, /min-h-9 rounded-full/);
  assert.match(language, /e\.key === "Escape"/);
  assert.ok(language.indexOf('aria-label="切换模型"') > language.indexOf("const composer"));
});
