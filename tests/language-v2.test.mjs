import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const lib = await import("../src/lib/language-chat.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const page = read("src/app/language/page.tsx");

test("历史迁移兼容v1且不破坏原数据", () => {
  const legacy = JSON.stringify([{ role: "user", content: "帮我写分镜" }, { role: "assistant", content: "好" }]);
  const s = lib.migrateLegacy(legacy, 1000);
  assert.equal(s.length, 1);
  assert.equal(s[0].title, "帮我写分镜");
  assert.equal(s[0].msgs.length, 2);
  assert.deepEqual(lib.migrateLegacy("坏数据"), []);
  assert.deepEqual(lib.migrateLegacy(null), []);
  assert.match(page, /LEGACY_KEY/);
  assert.doesNotMatch(page, /removeItem\(userStorageKey\(LEGACY_KEY/);
});
test("会话分组与标题本地生成", () => {
  const now = new Date("2026-12-28T12:00:00").getTime();
  const mk = (id, ago, pinned = false) => ({ id, title: id, createdAt: now - ago, updatedAt: now - ago, pinned, msgs: [] });
  const g = lib.groupSessions([mk("a", 0), mk("b", 86400000), mk("c", 3 * 86400000), mk("d", 30 * 86400000), mk("e", 30 * 86400000, true)], now);
  assert.deepEqual(g.map((x) => x.group), ["置顶", "今天", "昨天", "最近7天", "更早"]);
  assert.equal(lib.titleFromText("  你好   世界  "), "你好 世界");
});
test("偏好解析与最近使用", () => {
  assert.deepEqual(lib.parsePrefs("坏"), { favorites: [], recent: [] });
  assert.deepEqual(lib.touchRecent(["a", "b"], "b"), ["b", "a"]);
});
test("页面V2结构与业务保留", () => {
  for (const s of ["今天想创作什么？", "输入问题，或描述你想要的画面…", "提示词优化", "脚本创作", "分镜生成", "文案创作",
    "新建对话", "搜索历史对话", "回到底部", "重新生成", "发送到图片页", "发送到视频页", "购买积分",
    "Idempotency-Key", "text/event-stream", "isComposing", "maxLength={4000}", "userStorageKey(SESSIONS_KEY",
    "可能再次扣除积分", "服务端可能已生成并计费", "#0A211C", "#0F2D26", "#173A31", "#2F5D4F", "max-w-[800px]"])
    assert.ok(page.includes(s), s);
  // 快捷功能只填入不发送；无无效功能按钮
  assert.doesNotMatch(page, /setInput\(p\.text\)/); assert.doesNotMatch(page, /spec\.template/);
  for (const gone of ["Seedance 2.6", "HappyWan", "Kling 4.5", "presetId", "PRESET_SPECS"]) assert.ok(!page.includes(gone), gone);
  for (const bad of ["附件上传", "联网搜索", "语音输入", "深度思考"]) assert.ok(!page.includes(bad), bad);
  // 旧大模型列表首屏已删除
  assert.ok(!page.includes("选择模型</h2>"));
  // 模型切换在输入框内，顶部不再放选择器
  const composerAt = page.indexOf("const composer");
  const headerAt = page.indexOf("<header");
  assert.ok(page.indexOf('aria-label="切换模型"') > composerAt);
  assert.ok(!page.slice(headerAt, page.indexOf("</header>")).includes("setModelMenu"));
  assert.match(page, /md:bottom-full/); // 桌面菜单向上弹出
  assert.match(page, /fixed inset-x-0 bottom-0/); // 移动端底部面板
});
test("Markdown安全渲染不执行HTML", () => {
  const md = read("src/components/Markdown.tsx");
  assert.ok(!md.includes("dangerouslySetInnerHTML"));
  for (const s of ["复制代码", "blockquote", "<table"]) assert.ok(md.includes(s), s);
});
