import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("robots excludes private areas and points to sitemap", async () => {
  const robots = await read("src/app/robots.ts");
  for (const path of ["/admin/", "/api/", "/auth/"]) assert.match(robots, new RegExp(path.replaceAll("/", "\\/")));
  assert.match(robots, /sitemap\.xml/);
});

test("sitemap lists public pages only", async () => {
  const sitemap = await read("src/app/sitemap.ts");
  for (const path of ["/image", "/canvas", "/language", "/audio", "/buy"]) assert.ok(sitemap.includes(`"${path}"`), path);
  for (const path of ["/admin", "/api", "/auth"]) assert.ok(!sitemap.includes(`"${path}"`), path);
});

test("manifest and site URL fallback are wired", async () => {
  const [manifest, siteUrl] = await Promise.all([read("src/app/manifest.ts"), read("src/lib/site-url.ts")]);
  assert.match(manifest, /short_name: "keylife"/);
  assert.match(manifest, /display: "standalone"/);
  assert.match(siteUrl, /NEXT_PUBLIC_SITE_URL/);
  assert.match(siteUrl, /https:\/\/keylife\.cyou/);
});
