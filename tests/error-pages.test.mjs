import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("404 page links back to creation tools", async () => {
  const page = await read("src/app/not-found.tsx");
  assert.match(page, /页面不存在/);
  for (const href of ['href="/"', 'href="/image"', 'href="/canvas"']) assert.ok(page.includes(href), href);
});

test("error boundary retries without leaking details", async () => {
  const page = await read("src/app/error.tsx");
  assert.match(page, /"use client"/);
  assert.match(page, /reset\(\)/);
  assert.doesNotMatch(page, /error\.message/);
  assert.doesNotMatch(page, /error\.stack/);
});

test("loading page is announced to assistive tech", async () => {
  const page = await read("src/app/loading.tsx");
  assert.match(page, /aria-busy="true"/);
  assert.match(page, /aria-live="polite"/);
  assert.match(page, /正在加载/);
});
