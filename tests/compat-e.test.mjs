import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { copyText, detectInAppBrowser, formatLocalTime } from "../src/lib/browser-compat.ts";
import { prepareImage, uploadError } from "../src/lib/image-upload.ts";
import { videoRange } from "../src/lib/video-range.ts";

test("QQ variants, excluding standalone QQ Browser", () => {
  for (const ua of ["MQQBrowser/6.2 QQ/9.0", "QQi/9.0", "QQIntl/8", "Qzone", "QQWebView"]) {
    assert.equal(detectInAppBrowser(ua), "qq");
  }
  assert.equal(detectInAppBrowser("MQQBrowser/14"), null);
});

test("SQLite UTC and ISO timestamps agree, including with unavailable Intl", () => {
  const iso = "2026-01-03T12:13:14Z";
  const sqlite = "2026-01-03 12:13:14";
  assert.equal(formatLocalTime(sqlite), formatLocalTime(Date.parse(iso)));
  assert.equal(formatLocalTime("invalid"), "时间未知");
  const saved = Intl.DateTimeFormat;
  try {
    Intl.DateTimeFormat = undefined;
    assert.equal(formatLocalTime(sqlite), formatLocalTime(iso));
    assert.match(formatLocalTime(iso), /^2026-01-\d\d \d\d:13:14$/);
  } finally { Intl.DateTimeFormat = saved; }
});

test("GIF signatures cannot silently become a still image, even with spoofed MIME", async () => {
  for (const target of ["video", "canvas"]) {
    for (const header of ["GIF87a", "GIF89a"]) {
      await assert.rejects(prepareImage(new File([header], "file.png", { type: "image/png" }), target), /GIF.*动画/);
    }
    await assert.rejects(prepareImage(new File(["bad"], "photo.heic"), target), /HEIC.*JPG/);
  }
  assert.match(uploadError(new Error("decode")), /无法解码/);
});

test("missing clipboard API opens a manual copy with exact plain text", async () => {
  const previous = globalThis.window;
  try {
    globalThis.window = new EventTarget();
    const text = "<script>example</script>\n中文";
    let value;
    window.addEventListener("keylife:manual-copy", e => { value = e.detail; });
    assert.equal(await copyText(text), false);
    assert.equal(value, text);
  } finally { globalThis.window = previous; }
});

test("inline video for preview, canvas and lightbox", () => {
  for (const path of ["app/page.tsx", "app/canvas/page.tsx", "components/Lightbox.tsx"]) {
    const players = readFileSync("src/" + path, "utf8").match(/<video\b[^>]+>/g);
    assert.ok(players?.length, path);
    for (const tag of players) assert.match(tag, /\bplaysInline\b/);
  }
});

test("single range clamps to EOF, rejects unsatisfiable ranges and leaves multipart to full GET", async () => {
  const store = {
    head: async () => ({ size: 10 }),
    get: async (_, opts) => ({ body: opts.range }),
  };
  for (const [value, offset, length] of [["0-1",0,2], ["8-",8,2], ["-3",7,3], ["7-100",7,3], ["-20",0,10]]) {
    const result = await videoRange(store, "v", "bytes=" + value);
    assert.equal(result.status, 206);
    assert.deepEqual(result.body, { offset, length });
    assert.equal(result.contentRange, `bytes ${offset}-${offset + length - 1}/10`);
  }
  for (const r of ["bytes=10-", "bytes=3-2", "bytes=-0"]) {
    assert.equal((await videoRange(store, "v", r)).status, 416);
  }
  for (const r of ["bytes=-", "bytes=0-1,5-6", "items=1-2"]) {
    assert.equal(await videoRange(store, "v", r), undefined);
  }
});

test("a browser with HEIC decoding always emits JPEG, including small input without MIME", async () => {
  const originals = { Image: globalThis.Image, document: globalThis.document };
  try {
    globalThis.Image = class {
      naturalWidth = 400;
      naturalHeight = 300;
      set src(url) { assert.match(url, /^blob:/); this.onload(); }
    };
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, "canvas");
        return {
          getContext: () => ({ drawImage() {}, fillRect() {} }),
          toBlob(callback, type) {
            assert.equal(type, "image/jpeg");
            callback(new Blob([new Uint8Array(50)], { type }));
          },
        };
      },
    };
    for (const target of ["video", "canvas"]) {
      const result = await prepareImage(new File(["0000ftypheic"], "photo.heic"), target);
      assert.equal(result.file.type, "image/jpeg");
      assert.equal(result.file.name, "photo.jpg");
      assert.match(result.note, /400 × 300/);
    }
  } finally {
    for (const [name, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});
