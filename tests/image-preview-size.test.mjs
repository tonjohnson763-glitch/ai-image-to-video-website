import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("图片结果单张满宽大图、多张两列，点击灯箱放大预览", () => {
  const page = read("src/app/image/page.tsx");
  assert.match(page, /task\.images\.length === 1 \? "grid-cols-1" : "grid-cols-2"/);
  assert.match(page, /max-h-\[80vh\] w-auto max-w-full object-contain/);
  assert.match(page, /setPreview\(\{ kind: "image", src: img/);
  assert.match(page, /<Lightbox media=\{preview\}/);
  assert.doesNotMatch(page, /lg:grid-cols-4/);
  assert.match(page, /downloadHref\(task\.id, i\)/);
});
test("视频结果预览限高80vh自适应，不再小尺寸", () => {
  const page = read("src/app/page.tsx");
  assert.match(page, /<video[^>]*max-h-\[80vh\] w-auto max-w-full/);
  assert.doesNotMatch(page, /max-w-60/);
});
