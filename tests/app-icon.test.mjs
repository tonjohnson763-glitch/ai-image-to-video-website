import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/app/icon.tsx", import.meta.url), "utf8");

test("app icon is a 512x512 PNG via ImageResponse", () => {
  assert.match(src, /from "next\/og"/);
  assert.match(src, /width: 512, height: 512/);
  assert.match(src, /contentType = "image\/png"/);
  assert.match(src, /new ImageResponse/);
});

test("app icon uses brand colors and letter", () => {
  assert.match(src, /#132F2B/);
  assert.match(src, /#F3F9F6/);
  assert.match(src, />\s*K\s*</);
});
