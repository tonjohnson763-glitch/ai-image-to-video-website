// Local-only Chromium regression. Start Next on localhost:3210, install
// playwright-core in a temporary prefix and set NODE_PATH to its node_modules.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
});
try {
  for (const [width, height] of [
    [1363, 936],
    [1280, 720],
    [1920, 1080],
    [360, 800],
    [390, 844],
    [430, 932],
    [768, 1024],
    [1024, 768],
    [1180, 820],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      // Measure layout independently of the global hover translateY transition.
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    const errors = [];
    page.on("pageerror", (err) => {
      console.error(err.message);
      errors.push(err.message);
    });
    const shot = async (name) => {
      if (process.env.SHOTS)
        await page.screenshot({
          path: process.env.SHOTS + "/after-" + name + "-" + width + ".png",
        });
    };
    let signedIn = false;
    let posts = 0,
      mode;
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "challenges.cloudflare.com")
        return route.fulfill({
          contentType: "text/javascript",
          body: 'window.scriptLoads=(window.scriptLoads||0)+1;window.turnstile={render(el,opts){window.opts=opts;window.hostWidth=el.clientWidth;el.textContent="模拟验证";return "mock"},reset(){window.resets=(window.resets||0)+1},remove(){window.opts=null}}',
        });
      if (url.origin !== "http://localhost:3210") return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (new URL(page.url()).pathname === "/" && url.pathname === "/api/mode" && url.search === "?scope=video") {
        mode = route;
        return;
      }
      if (!signedIn && url.pathname === "/api/auth/me") return route.fulfill({ json: { user: null } });
      if (signedIn && url.pathname === "/api/auth/me")
        return route.fulfill({ json: { user: { id: "local", email: "test@example.com", emailVerified: true, credits: 200 } } });
      if (url.pathname === "/api/auth/login") {
        posts++;
        return route.fulfill({ status: 400, json: { error: "模拟失败" } });
      }
      return route.fulfill({
        json:
          url.pathname === "/api/auth/config"
            ? { turnstileSiteKey: "mock" }
            : {},
      });
    });
    const go = async (path) => {
      await page.goto("http://localhost:3210" + path, {
        waitUntil: path === "/" ? "domcontentloaded" : "networkidle",
        timeout: 60000,
      });
    };
    const button = (name) => page.getByRole("button", { name, exact: true });
    await go("/canvas");
    await page
      .getByText(/未登录（登录后云同步）/)
      .waitFor({ state: "attached" });
    await page
      .locator("button")
      .filter({ hasText: "生成视频" })
      .first()
      .click();
    const action = page
      .locator("[data-node] button")
      .filter({ hasText: "生成视频" });
    await action.waitFor({ state: "attached" });
    const box = await action.boundingBox();
    console.log(width, height, box);
    assert(box.y > 0 && box.y + box.height <= height);
    await action.click({ trial: true });
    const controls = page.locator("[data-video-controls]");
    const checkReachable = async (control) => {
      await control.scrollIntoViewIfNeeded();
      await control.click({ trial: true });
      const area = await controls.boundingBox();
      const rect = await control.boundingBox();
      const footer = await action.boundingBox();
      assert(rect.x >= area.x && rect.x + rect.width <= area.x + area.width);
      assert(
        rect.y >= area.y && rect.y + rect.height <= area.y + area.height + 0.5,
      );
      assert(area.y + area.height <= footer.y);
      assert.equal(
        footer.y,
        box.y,
        "scrolling controls moved the generate button",
      );
    };
    const aspects = controls.locator("button[aria-pressed]");
    assert((await aspects.count()) >= 2);
    for (const aspect of await aspects.all()) await checkReachable(aspect);
    const landscape = controls.getByRole("button", {
      name: "16:9",
      exact: true,
    });
    await landscape.click();
    assert.equal(await landscape.getAttribute("aria-pressed"), "true");
    const camera = controls.getByLabel("运镜");
    await checkReachable(camera);
    await camera.selectOption("固定镜头");
    assert.equal(await camera.inputValue(), "固定镜头");
    await action.click({ trial: true });
    await shot("canvas-controls");

    if (width === 1363) {
      const picker = controls.getByLabel("视频模型");
      const verifyRoute = async (id, pattern) => {
        await picker.selectOption(id);
        assert.equal(await picker.inputValue(), id);
        assert.match(
          await picker.locator("option:checked").innerText(),
          pattern,
        );
      };
      await verifyRoute("happywan-720", /\[WAN\] HappyWan 720P · 150积分/);
      await verifyRoute(
        "eva-req-happywan-720p",
        /\[EVA\] HappyWan · 720P · 81积分/,
      );
      await verifyRoute("eva-req-happywan-nv-request-line-l", /线路 L/);
      await verifyRoute("eva-req-happywan-request-line-p", /线路 P/);
      assert.equal(
        await picker.locator('option[value="eva-req-happywan-special-ac"]').count(),
        0,
      );
      await controls.getByRole("tab", { name: /按秒生成/ }).click();
      await verifyRoute("eva-happywan-second-line-j", /线路J/);
    }
    await shot("canvas");
    await button("缩小").click();
    await page
      .getByText("80%", { exact: true })
      .filter({ visible: true })
      .waitFor();
    await button("放大").click();
    await page
      .getByText("100%", { exact: true })
      .filter({ visible: true })
      .waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await action.waitFor({ state: "attached" });
    if (width === 1363) {
      await go("/image");
      await page.getByText(/Seedream 系列曾有部分线路/).waitFor();
      const login = button("登录");
      await login.first().click();
      await page.locator("input[type=email]").fill("test@example.com");
      await page.locator("input[type=password]").fill("test-password");
      await page.waitForFunction(() => !!window.opts);
      assert(await login.last().isDisabled());
      assert(await page.evaluate(() =>
        window.opts.size === (window.hostWidth < 300 ? "compact" : "normal")));
      await shot("auth");
      await page.evaluate(() => {
        window.staleCallback = window.opts.callback;
        window.opts.callback("before-resize");
      });
      await page.setViewportSize({ width: 320, height: 720 });
      await page.waitForFunction(() => window.opts?.size === "compact");
      await page.evaluate(() => window.staleCallback("late"));
      assert(await login.last().isDisabled());
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => window.opts?.size === "normal");
      await page.evaluate(() => window.opts.callback("temp"));
      await login.last().waitFor();
      await page.evaluate(() => window.opts["expired-callback"]());
      await page.getByText(/验证已过期/).waitFor();
      await page.locator("input[type=password]").press("Enter");
      assert.equal(posts, 0);
      await button("重新验证").click();
      await page.evaluate(() => window.opts.callback("ok"));
      await login.last().click();
      await page.waitForFunction(() => window.resets === 1);
      assert.equal(posts, 1);
      assert(await login.last().isDisabled());
      await button("关闭").click();
      await login.first().click();
      await page.waitForFunction(() => !!window.opts);
      assert(await login.last().isDisabled());
      assert.equal(await page.evaluate(() => window.scriptLoads), 1);
      await go("/buy");
      await page.getByText(/积分购买暂未开放/).waitFor();
      assert.equal(await button("暂未开放").count(), 3);
      await shot("buy");
      signedIn = true;
      await go("/");
      await page
        .getByText(/本站仅可上传 1 张参考图/)
        .first()
        .waitFor();
      assert.equal(await button("上传尾帧图片").count(), 0);
      const request = page.getByRole("tab", { name: "按次生成" }).first();
      await request.click();
      const search = page.getByLabel("搜索模型", { exact: true });
      await search.fill("线路 D");
      assert.match(await button("生成视频").innerText(), /—/);
      assert.equal(await button("登录").count(), 0);
      await mode.fulfill({
        json: {
          videoUserId: "local", evaModels: [{ id: "eva-muse-video-2", enabled: true }],
          videoModels: [],
          evaRequestModels: [
            "eva-req-seedance-2-0-request-line-d", "eva-req-happywan-720p", "eva-req-h3-30s-portrait",
          ].map(id => ({ id, enabled: true })),
        },
      });
      await shot("video");
      await page
        .locator("#video-picker button")
        .filter({ hasText: "Seedance 2.0 · 线路 D" })
        .filter({ hasText: "23.4积分/条起" })
        .click();
      await button("选择画幅和分辨率").click();
      for (const tier of ["480P", "1080P", "4K", "720P"])
        await page.locator('button[title^="' + tier + ' ·"]').click();
      await page.keyboard.press("Escape");
      await request.click();
      await search.fill("HappyWan");
      const menu = page.locator("#video-picker");
      await menu.getByText("[WAN] HappyWan 720P", { exact: true }).waitFor();
      await menu.getByText("[EVA] HappyWan · 720P", { exact: true }).waitFor();
      await search.fill("HappyWan · 720P");
      await page
        .locator("#video-picker button")
        .filter({ hasText: "HappyWan · 720P" })
        .click();
      await button("选择生成数量").click();
      await button("2").click();
      const summary = page.locator('[title="本次消耗积分"]');
      await page
        .getByText(/真实模式/)
        .first()
        .waitFor();
      assert.match(
        await summary.innerText(),
        /单价 81 积分 × 2 条，合计 162 积分/,
      );
      await button("上传尾帧图片").waitFor();
      await shot("batch");
      await request.click();
      await search.fill("H3");
      await page
        .locator("#video-picker button")
        .filter({ hasText: "MiniMax H3" })
        .first()
        .click();
      await page.getByText(/H3 系列曾出现参数提交失败/).waitFor();
      await shot("h3");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText(/H3 系列曾出现参数提交失败/).waitFor();
      assert.equal(await request.getAttribute("aria-selected"), "true");
      assert.match(await button("生成视频").innerText(), /—/);
      await page.locator("footer a").click({ trial: true });
      await go("/language");
      await button("切换模型").click();
      await search.fill("gpt");
      await page.getByText("匹配 13 / 共 39 个模型").waitFor();
      assert.equal(await button("收藏模型").count(), 13);
      await shot("language");
      await button("清空筛选").click();
      await page.getByText("匹配 39 / 共 39 个模型").waitFor();
      const toggle = button("切换模型");
      for (const path of ["escape", "outside", "toggle", "select"]) {
        const previous = await toggle.innerText();
        await search.fill("gpt");
        await button("gpt").click();
        await page.getByText("匹配 13 / 共 39 个模型").waitFor();
        if (path === "escape") await page.keyboard.press("Escape");
        if (path === "outside")
          await button("关闭模型菜单").click({ position: { x: width - 80, y: 140 } });
        if (path === "toggle") await toggle.press("Enter");
        if (path === "select")
          await page
            .getByRole("button", { name: /gpt-6\.2-astra 可用/ })
            .first()
            .click();
        await search.waitFor({ state: "hidden" });
        if (path === "select")
          assert.match(await toggle.innerText(), /gpt-6\.2-astra/);
        else assert.equal(await toggle.innerText(), previous);
        await toggle.click();
        assert.equal(await search.inputValue(), "");
        await page.getByText("匹配 39 / 共 39 个模型").waitFor();
        assert(await button("清空筛选").isDisabled());
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
