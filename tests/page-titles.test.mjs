import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, globSync } from "node:fs";

test("each page has a unique branded title", () => {
  const titles = new Set();
  for (const page of globSync("src/app/**/page.tsx")) {
    const layout = readFileSync(page.replace("page.tsx", "layout.tsx"), "utf8");
    const title = layout.match(/"([^"]+ \| keylife)"/)?.[1];
    assert.ok(title && !titles.has(title), page);
    titles.add(title);
  }
  assert.ok(titles.size >= 9);
});
