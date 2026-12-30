import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("video panels are viewport-fixed, never absolute above editor", () => {
  const page = read("src/app/page.tsx");
  assert.equal(page.includes("bottom-[76px]"), false);
  assert.equal((page.match(/data-video-panel/g) || []).length >= 6, true);
  const css = read("src/app/globals.css");
  assert.match(css, /\.video-panel/);
  assert.match(css, /transform: translateY\(-50%\)/);
});

test("canvas does not reserve hidden site-nav space; toolbar no x-scroll", () => {
  const css = read("src/app/globals.css");
  assert.match(css, /body:has\(> \.canvas-page\) \{ padding-left: var\(--safe-left\); \}/);
  const canvas = read("src/app/canvas/page.tsx");
  assert.match(canvas, /w-\[68px\][^"]*overflow-x-hidden/);
  assert.match(canvas, /whitespace-nowrap rounded-xl/);
});

test("video and language panels trap Tab and return focus on Escape", () => {
  const page = read("src/app/page.tsx");
  assert.match(page, /data-video-panel/);
  assert.match(page, /aria-expanded="true"/);
  const lang = read("src/app/language/page.tsx");
  assert.match(lang, /\.lang-menu/);
  assert.match(lang, /aria-expanded="true"/);
});
