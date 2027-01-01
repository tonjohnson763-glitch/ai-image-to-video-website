import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/app/apple-icon.tsx", import.meta.url), "utf8");

test("apple icon is a 180x180 PNG via ImageResponse", () => {
  assert.match(src, /from "next\/og"/);
  assert.match(src, /width: 180, height: 180/);
  assert.match(src, /contentType = "image\/png"/);
  assert.match(src, /new ImageResponse/);
});

test("apple icon uses brand colors and letter", () => {
  assert.match(src, /#132F2B/);
  assert.match(src, /#F3F9F6/);
  assert.match(src, />\s*K\s*</);
});
