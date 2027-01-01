// Run after npm run build. Isolated Chromium, local SQLite, no production accounts.
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const file = mkdtempSync(tmpdir() + "/kl-browser-") + "/fixture.db",
  secret = crypto.randomUUID();
const db = new DatabaseSync(file);
for (const f of readdirSync("migrations")
  .filter((n) => n.endsWith(".sql"))
  .sort())
  db.exec(readFileSync("migrations/" + f, "utf8"));
const id = crypto.randomUUID();
db.prepare(
  "insert into users(id,email,password_hash,salt,created_at) values(?,?,'','',datetime('now'))",
).run(id, "a".repeat(60) + "@example.invalid");
const marker =
  "private-probe@example.invalid https://example.invalid/?token=kl-sentinel";
db.prepare(
  "insert into image_tasks(id,user_id,prompt,error,mode,created_at,updated_at) values('isolation',?,?,?,'real',datetime('now'),datetime('now'))",
).run(id, marker, marker);
const forbidden = /private-probe|kl-sentinel/;
let leaked = false;
const inspect = (value) => {
  if (forbidden.test(String(value))) leaked = true;
};
const server = spawn(
  "node",
  ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3177"],
  {
    env: {
      PATH: process.env.PATH,
      HOME: tmpdir(),
      NEXT_TELEMETRY_DISABLED: "1",
      ADMIN_SECRET: secret,
      ADMIN_USERS_MODE: "write",
      SQLITE_PATH: file,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
server.stdout.on("data", inspect);
server.stderr.on("data", inspect);
let browser;
try {
  const url = "http://127.0.0.1:3177/admin";
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw Error("server stopped");
    if (await fetch(url).catch(() => null)) break;
    await delay(250);
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  for (const [width, height] of [
    [360, 800],
    [390, 844],
    [768, 1024],
    [1366, 768],
    [1440, 900],
  ]) {
    if (process.env.RACE_ONLY) break;
    const page = await browser.newPage({ viewport: { width, height } });
    page.on("console", (m) => inspect(m.text()));
    page.on("pageerror", inspect);
    page.setDefaultTimeout(12000);
    await page.route("**/*", (route) =>
      route.request().url().startsWith("http://127.0.0.1:3177/")
        ? route.continue()
        : route.abort(),
    );
    page.on("response", (r) => {
      if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(url);
    await page.getByPlaceholder("管理员口令").fill(secret);
    await click("登录");
    await click("用户");
    await page.getByText("查看详情 →").waitFor();
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(await overflow(), false);
    await click("查看详情 →");
    await page.getByPlaceholder("积分 · 最小 0.1").waitFor();
    const balance = () =>
      db.prepare("select credits from users where id=?").get(id).credits;
    for (const direction of ["plus", "minus"]) {
      await page.getByLabel("方向", { exact: true }).selectOption(direction);
      const amount = page.getByPlaceholder("积分 · 最小 0.1");
      if (width < 768) {
        await amount.focus();
        await page.setViewportSize({ width, height: height - 300 });
        await amount.scrollIntoViewIfNeeded();
        assert.ok(await amount.isVisible());
        assert.equal(await overflow(), false);
        await page.setViewportSize({ width, height });
      }
      await amount.fill("0.01");
      await page.locator("textarea").last().fill("测试");
      const preview = page.getByRole("button", { name: "预览并确认" });
      assert.ok(await preview.isDisabled());
      await amount.fill("0.1");
      const beforeCancel = balance();
      await preview.click();
      await click("取消");
      assert.equal(beforeCancel, balance());
      const before = balance();
      await preview.click();
      await click("确认执行");
      await page
        .getByText(/已完成 · 回执/)
        .first()
        .waitFor();
      await page.locator("[data-confirm]").waitFor({ state: "hidden" });
      assert.equal(balance(), before + (direction === "plus" ? 0.1 : -0.1));
      await page
        .locator(".kl-drawer")
        .getByText("可用 " + balance().toFixed(1), { exact: false })
        .first()
        .waitFor();
    }
    for (const name of [
      "积分流水",
      "生成记录",
      "兑换记录",
      "操作审计",
      "基本资料",
    ]) {
      await page
        .locator(".kl-drawer nav")
        .getByText(name, { exact: true })
        .click();
      await page.locator(".kl-drawer [aria-busy]").waitFor({ state: "hidden" });
      inspect(await page.content());
      assert.equal(await page.locator(".kl-drawer [role=alert]").count(), 0);
      assert.equal(await overflow(), false);
    }
    inspect(await page.content());
    assert.equal(leaked, false);
    await click("关闭");
    await page.close();
    console.log(width, height, "PASS");
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.clock.install();
  page.setDefaultTimeout(10000);
  const other = crypto.randomUUID();
  db.prepare(
    "insert into users(id,email,password_hash,salt,created_at) values(?,'other@example.invalid','','','2025-01-01')",
  ).run(other);
  let requests = 0,
    writes = 0,
    fail = 0;
  await page.route("**/*", async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (u.origin !== "http://127.0.0.1:3177") return route.abort();
    if (u.pathname === "/api/admin/users/search") {
      requests++;
      if (fail === 429)
        return route.fulfill({
          status: 429,
          headers: { "Retry-After": "180" },
          json: { error: "稍后重试" },
        });
      if (fail === 401)
        return route.fulfill({ status: 401, json: { error: "会话过期" } });
      if (fail === 503) return route.abort();
    }
    if (u.pathname.endsWith("/" + id)) {
      const response = await route.fetch();
      await delay(800);
      return route.fulfill({ response }).catch(() => {});
    }
    if (
      u.pathname === "/api/admin" &&
      req.method() === "POST" &&
      req.postDataJSON().action === "credits-adjust"
    ) {
      writes++;
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(url);
  await page.getByPlaceholder("管理员口令").fill(secret);
  const press = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await press("登录");
  await press("用户");
  const details = page.getByText("查看详情 →");
  await details.first().waitFor();
  await details.first().click();
  await press("关闭");
  await details.last().click();
  await page
    .locator(".kl-drawer b")
    .filter({ hasText: "other@example.invalid" })
    .waitFor();
  await delay(900);
  assert.equal(
    await page
      .locator(".kl-drawer b")
      .filter({ hasText: "other@example.invalid" })
      .count(),
    1,
  );
  await page.getByPlaceholder("积分 · 最小 0.1").fill("0.1");
  await page.locator(".kl-drawer textarea").fill("离线回执测试");
  await press("预览并确认");
  const count = requests;
  await page.clock.fastForward(190000);
  assert.equal(requests, count);
  await press("确认执行");
  await page
    .locator(".kl-form [role=status]")
    .getByText(/已查到回执/)
    .or(
      page.locator(".kl-form [role=status]").filter({ hasText: "已查到回执" }),
    )
    .first()
    .waitFor();
  assert.equal(writes, 1);
  await press("关闭");
  await delay(1000);
  const before = requests;
  const visibility = async (state) => {
    await page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  };
  await visibility(true);
  await page.clock.fastForward(180000);
  assert.equal(requests, before);
  fail = 429;
  await visibility(false);
  await page.getByText("稍后重试", { exact: false }).waitFor();
  assert.equal(requests, before + 1);
  await page.clock.fastForward(125000);
  assert.equal(requests, before + 1);
  fail = 503;
  await page.clock.fastForward(60000);
  await delay(500);
  assert.equal(requests, before + 2);
  fail = 401;
  await page.clock.fastForward(305000);
  await page.getByPlaceholder("管理员口令").waitFor();
  assert.equal(await page.locator(".kl-users").count(), 0);
  assert.equal(writes, 1);
  console.log(
    "A29 delayed A/B, lost acknowledgement, confirmation, hidden, 429, offline and expiry PASS",
  );
} finally {
  await browser?.close();
  server.kill();
  db.close();
}
