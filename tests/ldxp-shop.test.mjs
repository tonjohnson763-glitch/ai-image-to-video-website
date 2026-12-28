import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("链动小铺购买积分入口接入首页、图片页、语言页", () => {
  const shop = read("src/lib/shop.ts");
  assert.match(shop, /https:\/\/wzyp\.cn\/shop\/ZAQ5SC0F/);

  for (const path of ["src/app/page.tsx", "src/app/image/page.tsx", "src/app/language/page.tsx"]) {
    const page = read(path);
    assert.match(page, /CREDIT_SHOP_URL/, path);
    assert.match(page, /购买积分/, path);
    assert.match(page, /target="_blank" rel="noopener noreferrer"/, path);
    assert.doesNotMatch(page, /未接支付|未接在线支付/, path);
  }
});
