import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// 前端隐藏上游信息：客户端源码不得出现供应商名/内部 ID/进货价，
// 模型目录只能由 /api/mode 服务端下发（公开 ID + 售价积分）。
const root = new URL("..", import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, "");
const clientDirs = ["src/app", "src/components", "src/lib"];
const serverOnly = new Set([
  "src/lib/models.ts", "src/lib/eva-public-catalog.ts", "src/lib/model-limits.ts",
  "src/lib/public-model.ts", "src/lib/eva.ts", "src/lib/eva-llm.ts", "src/lib/eva-audio.ts",
  "src/lib/xpivot.ts", "src/lib/admin.ts", "src/lib/mode-status.ts", "src/lib/upstream-error.ts",
]);
function walk(dir, out = []) {
  for (const name of readdirSync(join(root, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) { if (!rel.includes("/api/") && !rel.endsWith("/api")) walk(rel, out); }
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
  }
  return out;
}
const files = clientDirs.flatMap((d) => walk(d)).filter((f) => !serverOnly.has(f) && !f.includes("/api/"));
const forbidden = /eva|xpivot|upstream|eveapis|上游|玄枢|进货/i;
const clientFiles = files.filter((f) => {
  const t = readFileSync(join(root, f), "utf8");
  return t.includes('"use client"') || f.startsWith("src/components/") || f === "src/lib/public-models.ts" || f === "src/lib/use-video-mode.ts" || f === "src/lib/hot-prompts.ts";
});
test("client sources contain no upstream identity", () => {
  const hits = [];
  for (const f of clientFiles) {
    const t = readFileSync(join(root, f), "utf8");
    if (forbidden.test(t)) hits.push(f);
    assert.doesNotMatch(t, /from "@\/lib\/(models|eva-public-catalog|model-limits|public-model)"/, f);
  }
  assert.deepEqual(hits, []);
});
test("catalog pages fetch server catalog", () => {
  for (const f of ["src/lib/use-video-mode.ts", "src/app/image/page.tsx", "src/app/language/page.tsx", "src/app/canvas/page.tsx"])
    assert.match(readFileSync(join(root, f), "utf8"), /\/api\/mode/, f);
});
test("client API paths are neutral", () => {
  for (const f of clientFiles) {
    const t = readFileSync(join(root, f), "utf8");
    assert.doesNotMatch(t, /\/api\/eva-/, f);
  }
});
