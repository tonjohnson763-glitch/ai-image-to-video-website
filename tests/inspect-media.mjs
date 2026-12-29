// Local only. Start Next on 127.0.0.1:3220 and supply playwright-core via NODE_PATH.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import sharp from "sharp";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium" });
const origin = "http://127.0.0.1:3220";
const prompt = "手动复制\n<example>";
const writes = [], errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true,
    serviceWorkers: "block", reducedMotion: "reduce", userAgent: "Mozilla/5.0 Mobile QQ/9.0" });
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (req.method() !== "GET") { writes.push(url.pathname); return route.abort(); }
    const fixtures = {
      "/api/auth/me": { user: page.url().endsWith("/canvas") ? null : { id: "local", email: "local@example.invalid", emailVerified: true, credits: 10 }, manualPaymentEnabled: false },
      "/api/history": { items: [{ id: "fixture", prompt, duration: 5, createdAt: "2026-01-03 12:13:14" }] },
      "/api/buy/orders": { orders: [{ id: "a".repeat(90), credits: 10, amountYuan: 1, status: "pending_payment" }] },
    };
    return route.fulfill({ json: fixtures[url.pathname] ?? {} });
  });
  const go = path => page.goto(origin + path, { waitUntil: "networkidle" });
  const button = name => page.getByRole("button", { name, exact: true });
  await go("/buy");
  await page.getByRole("note").filter({ hasText: "QQ" }).waitFor();
  await button("关闭提示").click();
  for (const width of [320,360,375,390,412,430,768,1024,1366]) {
    await page.setViewportSize({ width, height: 740 });
    assert.equal(await button("暂未开放").count(), 3);
    assert.equal(await page.locator("main button:disabled").count(), 3);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll("main input,main button")].every(el => {
        const box = el.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.height >= 44;
      })));
  }
  console.log("QQ hint and closed shop at nine widths OK");
  await page.setViewportSize({ width: 320, height: 740 });
  await go("/image");
  const picker = page.getByRole("button", { name: /^选择模型，当前/ });
  for (const mode of ["native","throws","missing"]) {
    if (mode !== "native") await page.evaluate(mode => {
      HTMLDialogElement.prototype.showModal = mode === "missing" ? undefined : () => { throw Error("unsupported"); };
    }, mode);
    await picker.click();
    const dialog = page.getByRole("dialog", { name: "选择生图模型" });
    await dialog.waitFor();
    assert.equal(await dialog.evaluate(el => el.tagName), mode === "native" ? "DIALOG" : "DIV");
    await dialog.getByRole("searchbox").fill("seed");
    // Native search fields consume Escape to clear their text.
    if (mode === "native") await dialog.getByRole("searchbox").fill("");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert(await picker.evaluate(el => el === document.activeElement));
  }
  await picker.click();
  await page.locator('[role="dialog"] button[aria-pressed=false]:enabled:has(span)').first().click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  console.log("Native dialog, throwing/missing showModal, search, selection and focus OK");
  await go("/");
  const upload = page.locator('input[type="file"]').first();
  const source = sharp({ create: { width: 360, height: 480, channels: 3, background: "#203040" } });
  const avif = await source.avif().toBuffer();
  await upload.setInputFiles({ name: "frame.avif", mimeType: "image/avif", buffer: avif });
  await page.getByText(/已选参考图：frame.jpg/).waitFor();
  await upload.setInputFiles({ name: "renamed.jpg", mimeType: "image/jpeg", buffer: Buffer.from("GIF89a") });
  await page.getByRole("alert").filter({ hasText: "GIF" }).first().waitFor();
  await upload.setInputFiles({ name: "bad.heic", mimeType: "image/heic", buffer: Buffer.from("0000ftypheic0000") });
  await page.getByRole("alert").filter({ hasText: "无法解码" }).first().waitFor();
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async () => { throw Error("denied"); } },
  }));
  await button("复制提示词").click();
  const field = page.getByLabel("待复制内容");
  assert.equal(await field.inputValue(), prompt);
  assert.equal(await field.evaluate(el => el.selectionEnd - el.selectionStart), prompt.length);
  await button("关闭").click();
  assert.equal(await button("已复制").count(), 0);
  assert(!await page.getByText(/Invalid Date/).count());
  await page.locator(".video-actions button").first().click();
  await page.locator("#video-picker").getByText("按次生成", { exact: true }).click();
  await page.getByText(/EVA API 视频项目（按次 · 37 个）/).waitFor();
  console.log("AVIF conversion, GIF and HEIC rejection, clipboard fallback and catalog OK");
  await go("/canvas");
  const asset = page.locator('input[accept*="image/"]').first();
  await asset.setInputFiles({ name: "canvas.avif", mimeType: "image/avif", buffer: avif });
  await page.locator('img[alt="图片节点预览"][src^="data:image/jpeg"]').first().waitFor();
  await asset.setInputFiles({ name: "animated.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await page.getByText(/不支持 GIF/).first().waitFor();
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log("Canvas conversion and GIF rejection OK, no API writes");
} finally { await browser.close(); }
