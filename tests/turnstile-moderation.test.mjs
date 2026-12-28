import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Turnstile 免费方案：site key 已配置，secret 只走 Cloudflare Secret", () => {
  const wrangler = read("wrangler.jsonc");
  assert.match(wrangler, /"TURNSTILE_SITE_KEY": "0x4AAAAAA/);
  assert.doesNotMatch(wrangler, /TURNSTILE_SECRET_KEY/);
  const auth = read("src/lib/auth.ts");
  assert.match(auth, /challenges\.cloudflare\.com\/turnstile\/v0\/siteverify/);
  for (const path of [
    "src/app/api/auth/login/route.ts",
    "src/app/api/auth/register/route.ts",
    "src/app/api/auth/forgot-password/route.ts",
    "src/app/api/auth/resend-verification/route.ts",
  ]) assert.match(read(path), /verifyTurnstile/, path);
});

test("内容审核覆盖全部生成入口且拦截记日志", () => {
  const entries = {
    "src/app/api/generate/route.ts": "video-generate",
    "src/app/api/image/generate/route.ts": "image-generate",
    "src/app/api/eva-image/generate/route.ts": "eva-image-generate",
    "src/app/api/eva-assistant/chat/route.ts": "eva-assistant-chat",
  };
  for (const [path, entry] of Object.entries(entries)) {
    const src = read(path);
    assert.match(src, /moderatePrompt/, path);
    assert.match(src, new RegExp(`saveModerationLog\\(mod\\.category!, "${entry}"`), path);
    assert.match(src, /moderation_blocked/, path);
  }
});

test("审核归一化防全角/零宽/分隔符绕过", () => {
  const mod = read("src/lib/moderation.ts");
  assert.match(mod, /normalize\("NFKC"\)/);
  assert.match(mod, /\\u200b-\\u200d\\ufeff/);
});
