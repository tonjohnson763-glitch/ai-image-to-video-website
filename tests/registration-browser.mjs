// Run against a local production build on port 3210. No external requests.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium"});
try {
  for (const width of [390, 1366]) {
    const page = await browser.newPage({viewport:{width,height:840}});
    page.setDefaultTimeout(8000);
    const posts = [];
    await page.route("**/*", route => {
      const req = route.request(), url = new URL(req.url());
      if (url.hostname === "challenges.cloudflare.com")
        return route.fulfill({contentType:"text/javascript", body:`
          let seq=0, opts;
          window.turnstile={render(el,o){opts=o;o.callback(String(++seq));return "id"},
            reset(){opts.callback(String(++seq))},remove(){}};
        `});
      if (url.origin !== "http://localhost:3210") return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() === "POST") posts.push([url.pathname,req.postDataJSON()]);
      return route.fulfill({json:{turnstileSiteKey:"mock",user:null,ok:true}});
    });
    await page.goto("http://localhost:3210/", {waitUntil:"networkidle"});
    const button = name => page.getByRole("button",{name,exact:true}).first();
    await button("注册").click();
    await page.locator('input[type=email]').fill("fixture@qq.com");
    await page.locator('input[type=password]').fill("mock-password");
    await button("发送验证码").click();
    const input = page.locator('[autocomplete="one-time-code"]');
    await input.waitFor();
    assert.ok(await button("完成注册").isDisabled());
    assert.ok(await page.getByText(/秒后重发/).isDisabled());
    if (width === 390) {
      await button("重发验证码").click({timeout:75000});
      await page.getByText("请查收最新验证码").waitFor();
      const [path, body] = posts.splice(1,1)[0];
      assert.equal(path,"/api/auth/resend-verification");
      assert.ok(body.turnstileToken);
      assert.notEqual(body.turnstileToken,posts[0][1].turnstileToken);
    }
    await input.fill("001234");
    await button("完成注册").click();
    await page.getByText("注册成功，请重新输入密码登录").waitFor();
    assert.equal(await page.locator('input[type=password]').inputValue(), "");
    assert.deepEqual(posts.map(p=>p[0]), ["/api/auth/register","/api/auth/verify-email"]);
    assert.equal(posts[1][1].code,"001234");
    await page.close();
    console.log("registration OK",width);
  }
} finally { await browser.close(); }
