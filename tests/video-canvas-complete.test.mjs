import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CANVAS_HISTORY_LIMIT,
  UndoHistory,
  buildCanvasExport,
  parseCanvasImport,
} from "../src/lib/canvas-history.ts";
import {
  clearVideoPromptDraft,
  readVideoPromptDraft,
  videoPromptDraftKey,
  writeVideoPromptDraft,
} from "../src/lib/prompt-draft.ts";

const canvas = readFileSync("src/app/canvas/page.tsx", "utf8");
const page = readFileSync("src/app/page.tsx", "utf8");

// ---------- 画布撤销/重做历史栈 ----------

test("undo/redo roundtrip restores snapshots in order", () => {
  const h = new UndoHistory();
  assert.equal(h.canUndo, false);
  assert.equal(h.undo("a"), null);
  h.push("s0"); // 变更前快照
  h.push("s1");
  assert.equal(h.canUndo, true);
  assert.equal(h.undo("s2"), "s1");
  assert.equal(h.undo("s1"), "s0");
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, true);
  assert.equal(h.redo("s0"), "s1");
  assert.equal(h.redo("s1"), "s2");
  assert.equal(h.canRedo, false);
  assert.equal(h.redo("s2"), null);
});

test("history stack caps at 50 and drops the oldest", () => {
  const h = new UndoHistory();
  for (let i = 0; i < CANVAS_HISTORY_LIMIT + 10; i++) h.push(i);
  assert.equal(h.size, CANVAS_HISTORY_LIMIT);
  let cur = CANVAS_HISTORY_LIMIT + 10;
  for (let i = 0; i < CANVAS_HISTORY_LIMIT; i++) cur = h.undo(cur);
  assert.equal(cur, 10); // 最旧的 0..9 已被丢弃
  assert.equal(h.canUndo, false);
});

test("new change after undo clears the redo stack", () => {
  const h = new UndoHistory();
  h.push("s0");
  assert.equal(h.undo("s1"), "s0");
  assert.equal(h.canRedo, true);
  h.push("s0-edited");
  assert.equal(h.canRedo, false);
  assert.equal(h.redo("x"), null);
});

test("clear empties both stacks (account switch)", () => {
  const h = new UndoHistory();
  h.push("s0");
  h.undo("s1");
  h.clear();
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
  assert.equal(h.size, 0);
});

// ---------- 画布导出/导入 ----------

const sampleState = {
  projectName: "雪地跳舞",
  viewport: { x: 10, y: -20, k: 1.2 },
  nodes: [
    { id: "n1", kind: "text", x: 0, y: 0, data: { text: "雪地旋转" } },
    {
      id: "n2",
      kind: "video",
      x: 400,
      y: 0,
      data: { prompt: "跳舞", model: "eva-muse-video-2", duration: 5, taskId: "t-1", status: "processing", progress: 40 },
    },
  ],
  edges: [{ id: "e1", from: "n1", to: "n2" }],
};

test("export then import roundtrips nodes/edges/viewport/name", () => {
  const file = buildCanvasExport(sampleState, new Date("2026-12-28T00:00:00Z"));
  assert.equal(file.kind, "keylife-canvas-project");
  assert.equal(file.version, 1);
  const result = parseCanvasImport(JSON.stringify(file));
  assert.equal(result.ok, true);
  assert.equal(result.state.projectName, "雪地跳舞");
  assert.deepEqual(result.state.viewport, { x: 10, y: -20, k: 1.2 });
  assert.equal(result.state.nodes.length, 2);
  assert.deepEqual(result.state.edges, [{ id: "e1", from: "n1", to: "n2" }]);
  assert.equal(result.state.nodes[0].data.text, "雪地旋转");
});

test("import strips transient generation state so polling does not resume", () => {
  const result = parseCanvasImport(JSON.stringify(buildCanvasExport(sampleState)));
  assert.equal(result.ok, true);
  const video = result.state.nodes[1].data;
  assert.equal(video.taskId, undefined);
  assert.equal(video.status, undefined);
  assert.equal(video.progress, undefined);
  assert.equal(video.prompt, "跳舞");
});

test("import rejects malformed files without producing state", () => {
  const bad = [
    "not json{",
    JSON.stringify([1, 2]),
    JSON.stringify({ kind: "other-app", nodes: [], edges: [] }),
    JSON.stringify({ kind: "keylife-canvas-project", version: 99, nodes: [], edges: [] }),
    JSON.stringify({ nodes: "x", edges: [] }),
    // 重复节点 id
    JSON.stringify({ nodes: [
      { id: "a", kind: "text", x: 0, y: 0, data: {} },
      { id: "a", kind: "text", x: 1, y: 1, data: {} },
    ], edges: [] }),
    // 不支持的节点类型
    JSON.stringify({ nodes: [{ id: "a", kind: "hologram", x: 0, y: 0, data: {} }], edges: [] }),
    // 位置不是数字
    JSON.stringify({ nodes: [{ id: "a", kind: "text", x: "0", y: 0, data: {} }], edges: [] }),
    // data 不是对象
    JSON.stringify({ nodes: [{ id: "a", kind: "text", x: 0, y: 0, data: "x" }], edges: [] }),
    // 连线指向不存在的节点
    JSON.stringify({
      nodes: [{ id: "a", kind: "text", x: 0, y: 0, data: {} }],
      edges: [{ id: "e", from: "a", to: "ghost" }],
    }),
    // 自连线
    JSON.stringify({
      nodes: [{ id: "a", kind: "text", x: 0, y: 0, data: {} }],
      edges: [{ id: "e", from: "a", to: "a" }],
    }),
    // 视图缩放非法
    JSON.stringify({ nodes: [], edges: [], viewport: { x: 0, y: 0, k: 0 } }),
  ];
  for (const text of bad) {
    const result = parseCanvasImport(text);
    assert.equal(result.ok, false, text);
    assert.equal(typeof result.error, "string");
    assert.ok(result.error.length > 0);
  }
});

test("import migrates legacy prompt nodes and clamps viewport zoom", () => {
  const result = parseCanvasImport(JSON.stringify({
    nodes: [{ id: "a", kind: "prompt", x: 0, y: 0, data: { prompt: "旧提示词" } }],
    edges: [],
    viewport: { x: 0, y: 0, k: 99 },
  }));
  assert.equal(result.ok, true);
  assert.equal(result.state.nodes[0].kind, "text");
  assert.equal(result.state.nodes[0].data.text, "旧提示词");
  assert.equal(result.state.viewport.k, 2.5);
  assert.equal(result.state.projectName, "未命名项目");
});

// ---------- 视频页提示词草稿 ----------

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("prompt draft is isolated per account, guest separate", () => {
  const storage = fakeStorage();
  writeVideoPromptDraft(storage, "user-a", "甲的草稿");
  writeVideoPromptDraft(storage, "user-b", "乙的草稿");
  writeVideoPromptDraft(storage, null, "游客草稿");
  assert.equal(readVideoPromptDraft(storage, "user-a"), "甲的草稿");
  assert.equal(readVideoPromptDraft(storage, "user-b"), "乙的草稿");
  assert.equal(readVideoPromptDraft(storage, null), "游客草稿");
  assert.notEqual(videoPromptDraftKey("user-a"), videoPromptDraftKey(null));
});

test("writing empty text or clearing removes only that account's draft", () => {
  const storage = fakeStorage();
  writeVideoPromptDraft(storage, "user-a", "甲");
  writeVideoPromptDraft(storage, "user-b", "乙");
  writeVideoPromptDraft(storage, "user-a", "");
  assert.equal(readVideoPromptDraft(storage, "user-a"), "");
  assert.equal(readVideoPromptDraft(storage, "user-b"), "乙");
  clearVideoPromptDraft(storage, "user-b");
  assert.equal(readVideoPromptDraft(storage, "user-b"), "");
});

// ---------- 页面接线 ----------

test("canvas wires undo/redo shortcuts, buttons, drag merge, text debounce", () => {
  assert.match(canvas, /new UndoHistory<CanvasState>\(\)/);
  assert.match(canvas, /e\.key\.toLowerCase\(\) === "z"/);
  assert.match(canvas, /e\.shiftKey\) redoCanvas\(\); else undoCanvas\(\)/);
  assert.match(canvas, /e\.key\.toLowerCase\(\) === "y"/);
  assert.match(canvas, /disabled=\{!canUndo\}[^>]*onClick=\{undoCanvas\}/);
  assert.match(canvas, /disabled=\{!canRedo\}[^>]*onClick=\{redoCanvas\}/);
  assert.match(canvas, /aria-label="撤销"/);
  assert.match(canvas, /aria-label="重做"/);
  // 拖拽首次移动才入栈（连续移动合并为一次）
  assert.match(canvas, /if \(!drag\.moved && \(dx !== 0 \|\| dy !== 0\)\) \{ drag\.moved = true; pushHistory\(\);\}/);
  // 文本输入防抖入栈
  assert.match(canvas, /updateNode\(node\.id, \{ text: e\.target\.value\}, "debounce"\)/);
  assert.match(canvas, /updateNode\(node\.id, \{ prompt: e\.target\.value\}, "debounce"\)/);
  assert.match(canvas, /\}, 700\)/);
  // 节点/连线变更入栈，生成轮询不入栈
  assert.match(canvas, /function deleteNode\(id: string\) \{\s*pushHistory\(\);/);
  assert.match(canvas, /\}, "none"\);/);
  // 账号切换清栈
  assert.match(canvas, /historyRef\.current\.clear\(\);/);
});

test("canvas export downloads JSON and import confirms before overwriting", () => {
  assert.match(canvas, /buildCanvasExport\(stateRef\.current\)/);
  assert.match(canvas, /a\.download = `\$\{safeName\}\.keylife-canvas\.json`/);
  assert.match(canvas, /parseCanvasImport\(text\)/);
  assert.match(canvas, /导入失败：\$\{result\.error\}，当前画布未改动/);
  assert.match(canvas, /window\.confirm\(`导入将覆盖当前画布/);
  assert.match(canvas, /已取消导入，当前画布未改动/);
  // 覆盖前入栈，导入本身可撤销
  assert.match(canvas, /pushHistory\(\);\s*setState\(\{ nodes: imported\.nodes/);
  assert.match(canvas, /导出项目 JSON/);
  assert.match(canvas, /导入项目 JSON（覆盖当前）/);
});

test("video page autosaves and restores prompt draft per account", () => {
  assert.match(page, /readVideoPromptDraft\(localStorage, draftUserId\)/);
  assert.match(page, /writeVideoPromptDraft\(localStorage, draftUserId, prompt\)/);
  assert.match(page, /const draftUserId = user\?\.id \?\? null;/);
  assert.match(page, /addEventListener\("pagehide", flush\)/);
  assert.match(page, /清空提示词/);
  assert.match(page, /clearVideoPromptDraft\(localStorage, draftUserId\)/);
  // 生成成功不清草稿：completed 分支附近没有清草稿/清空提示词
  assert.doesNotMatch(page, /status === "completed"[\s\S]{0,300}clearVideoPromptDraft/);
  assert.equal((page.match(/setPrompt\(""\)/g) ?? []).length, 1);
});
