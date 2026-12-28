import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("购买积分入口走站内 /buy，不再跳外站", () => {
  const shop = read("src/lib/shop.ts");
  assert.match(shop, /CREDIT_SHOP_URL = "\/buy"/);
  assert.doesNotMatch(shop, /https?:/);

  for (const path of ["src/app/page.tsx", "src/app/image/page.tsx", "src/app/language/page.tsx"]) {
    const page = read(path);
    assert.match(page, /CREDIT_SHOP_URL/, path);
    assert.match(page, /购买积分/, path);
    assert.doesNotMatch(page, /CREDIT_SHOP_URL[^>]*target="_blank"/, path);
  }

  const buy = read("src/app/buy/page.tsx");
  assert.match(buy, /1 元 = 10 积分/);
  assert.match(buy, /credits: 75/);
  assert.match(buy, /credits: 150/);
  assert.match(buy, /credits: 300/);
  assert.match(buy, /收款码即将上线/);
  assert.match(buy, /兑换码/);
});
