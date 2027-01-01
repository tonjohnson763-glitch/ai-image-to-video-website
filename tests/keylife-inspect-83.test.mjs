import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { UndoHistory, parseCanvasImport } from "../src/lib/canvas-history.ts";
import { canvasReplica } from "../src/lib/canvas-replica.ts";
import { videoStatus } from "../src/lib/use-video-mode.ts";
import { defaultResolution, videoCredits } from "../src/lib/public-models.ts";
import { CLOSED_NOTICE } from "../src/lib/shop.ts";

registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog"].includes(name) ? name + ".ts" : name, ctx);
}});
const models = await import("../src/lib/models.ts");
const read = path => readFileSync(path, "utf8");
const canvas = read("src/app/canvas/page.tsx");
// Execute the page's actual graph traversal and submission handler with local IO spies.
const section = (start, end) => canvas.slice(canvas.indexOf(start), canvas.indexOf(end, canvas.indexOf(start)));
const body = stripTypeScriptTypes(section("function connectedInputs", "const nodeRequestKeys") +
  section("async function generateVideo", "function aiCreate"));
const makeHandler = new Function("deps", `
  const { nodes, edges, stateRef, fetch, updateNode, nodeRequestKeys, videoMode,
    catalog, requestModels, defaultResolution, videoCredits } = deps;
  const userId = "test", loadedForRef = { current: userId }, CAMERA_MOTIONS = [];
  ${body}
  return generateVideo;
`);
const image = id => ({ id, kind: "image", x: 0, y: 0, data: {
  imageDataUrl: "data:image/png;base64," + btoa(id),
}});
const video = { id: "v", kind: "video", x: 1, y: 1, data: { prompt: "test", model: "eva-req-happywan-720p" } };
const project = ids => ({
  nodes: [image("other"), image("a"), image("b"), video],
  edges: ids.map((from, i) => ({ id: String(i), from, to: "v" })),
  projectName: "old", viewport: { x: 0, y: 0, k: 1 },
});
async function run(state, status = "可用", disconnect = false) {
  const calls = [], patches = [], forms = [];
  let keys = 0;
  const generate = makeHandler({
    ...state, stateRef: { current: state },
    catalog: models.ALL_VIDEO_MODELS.map(m => ({ ...m, billing: m.provider === "eva" ? (m.billing ?? "second") : undefined })),
    requestModels: [], defaultResolution, videoCredits,
    videoMode: { status: () => status, canSubmit: () => status === "可用" },
    nodeRequestKeys: { current: { acquire() { keys++; return { key: "test", accept() {} }; } } },
    updateNode: (_, patch, history) => { assert.equal(history, "none"); patches.push(patch); },
    fetch: async (url, init) => {
      calls.push(url);
      if (disconnect) state.edges = [];
      if (init) { forms.push(init.body); return Response.json({ id: "fake" }); }
      return new Response(atob(url.split(",")[1]), { headers: { "Content-Type": "image/png" } });
    },
  });
  await generate(state.nodes.find(n => n.id === "v"));
  return { calls, patches, keys, forms };
}
const message = "请先将需要使用的图片节点连接到此视频节点。";
function blocked(result, error = message) {
  assert.deepEqual(result, { calls: [], patches: [{ error }], keys: 0, forms: [] });
}
test("unconnected images never trigger reads, uploads, task creation or billing", async () => {
  blocked(await run(project([])));
});
test("dangling, malformed, empty and non-image sources cannot select another canvas image", async () => {
  for (const url of ["", "   ", "invalid", undefined]) {
    const state = project(["missing", "a", "v"]);
    state.nodes[1].data.imageDataUrl = url;
    blocked(await run(state));
  }
});
test("only connected frame is uploaded and disconnect invalidates previous selection", async () => {
  const state = project(["b"]);
  const { forms: [form] } = await run(state);
  assert.equal(await form.get("image").text(), "b");
  assert.equal(form.has("lastImage"), false);
  state.edges = [];
  blocked(await run(state));
});
test("disconnect while reading frame never starts a task", async () => {
  const result = await run(project(["a"]), "可用", true);
  assert.equal(result.keys, 0);
  assert.equal(result.forms.length, 0);
  assert.deepEqual(result.patches, [{ error: message }]);
});
test("explicit first and last follow edge order and ignore duplicate sources", async () => {
  const { forms: [form] } = await run(project(["b", "b", "a"]));
  assert.equal(await form.get("image").text(), "b");
  assert.equal(await form.get("lastImage").text(), "a");
  assert.equal(form.get("expectedCredits"), "81");
});
test("legacy project, undo/redo and replica preserve disconnected input", async () => {
  const old = parseCanvasImport(JSON.stringify(project([])));
  assert.ok(old.ok);
  const history = new UndoHistory();
  history.push(project(["a"]));
  const connected = history.undo(old.state);
  assert.equal((await run(connected)).forms.length, 1);
  const restored = history.redo(connected);
  blocked(await run(restored));
  let saved;
  const replica = canvasReplica({ initial: restored, pristine: false, delay: 0,
    fingerprint: JSON.stringify, read: async () => null,
    write: async state => { saved = structuredClone(state); return 1; },
    accept() {}, conflict() {}, status() {},
  });
  await replica.start();
  await new Promise(resolve => setTimeout(resolve, 25));
  blocked(await run(saved));
});
test("video status distinguishes identity, readiness, pause, failure and demo", async () => {
  const user = { id: "a", emailVerified: true };
  const model = models.VIDEO_MODELS.find(m => m.id === "happywan-720");
  const data = { rows: new Map([[model.id, { enabled: false }]]) };
  assert.equal(videoStatus(model, null, data), "登录后使用");
  assert.equal(videoStatus(model, { id: "a" }, data), "未验证邮箱");
  assert.equal(videoStatus(model, user, data), "暂未开放");
  assert.equal(videoStatus(model, user, { ...data, demo: true }), "演示模式");
  assert.equal(videoStatus(model, user, null), "配置加载失败");
  assert.equal(videoStatus(model, user, undefined), "配置加载中");
  data.rows.get(model.id).enabled = true;
  assert.equal(videoStatus(model, user, data), "可用");
  assert.equal(videoStatus({ ...model, unavailable: true }, user, data), "暂不可用");
  for (const status of ["配置加载中", "配置加载失败", "未验证邮箱", "登录后使用", "暂未开放", "暂不可用", "演示模式"])
    blocked(await run(project(["a"]), status), status);
});
test("HappyWan single-tier names and prices remain distinct", () => {
  for (const [id, cost] of [["happywan-720", 150], ["eva-req-happywan-720p", 81]]) {
    const m = models.ALL_VIDEO_MODELS.find(m => m.id === id);
    assert.ok(models.canvasModelName(m).startsWith("HappyWan"));
    assert.ok(!/EVA|WAN\]|玄枢/.test(models.canvasModelName(m)));
    assert.ok(models.videoStartingPrice(m).startsWith(cost + "积分"));
  }
});
test("shop copy uses the existing sales flag on all generation pages", () => {
  assert.equal(CLOSED_NOTICE, "积分购买暂未开放，已有兑换码可正常兑换。");
  for (const dir of ["", "image/", "language/"]) {
    const source = read("src/app/" + dir + "page.tsx");
    assert.match(source, /onSalesChange=\{setSalesOpen\}/);
    assert.match(source, /salesOpen \? "购买积分" : "积分与兑换"/);
    assert.match(source, /CLOSED_NOTICE/);
  }
});

test("account changes invalidate permissions immediately and discard late mode replies", async () => {
  // Run the hook with deterministic state, effect cleanup and deferred HTTP responses.
  let state, previous, cleanup;
  const requests = [];
  const source = read("src/lib/use-video-mode.ts");
  const hook = new Function("useState", "useEffect", "fetch", stripTypeScriptTypes(
    source.slice(source.indexOf("type Snapshot")).replaceAll("export function", "function")
  ) + "\nreturn useVideoMode;")(
    initial => [state ??= initial, next => { state = next; }],
    (effect, deps) => {
      const key = JSON.stringify(deps);
      if (key === previous) return;
      cleanup?.();
      previous = key;
      cleanup = effect();
    },
    () => {
      const request = Promise.withResolvers();
      requests.push(request);
      return request.promise;
    },
  );
  const a = { id: "a", emailVerified: true }, b = { ...a, id: "b" };
  const model = models.VIDEO_MODELS[0];
  async function reply(index, owner, enabled) {
    requests[index].resolve(Response.json({
      videoUserId: owner, videoModels: [{ id: model.id, enabled }], modelsSecond: [], modelsRequest: [],
    }));
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(hook(null, false).snapshot, undefined);
  assert.equal(requests.length, 0);
  assert.equal(hook(null).canSubmit(model), false);
  assert.equal(hook(a).canSubmit(model), false);
  await reply(1, "a", true);
  assert.equal(hook(a).canSubmit(model), true);
  assert.equal(hook(b).canSubmit(model), false);
  await reply(2, "b", false);
  await reply(0, null, false);
  assert.equal(hook(b).status(model), "暂未开放");
  assert.equal(hook(null).canSubmit(model), false);
  assert.equal(hook(a).canSubmit(model), false);
  await reply(4, "b", true);
  assert.equal(hook(a).status(model), "配置加载失败");
  assert.equal(hook(a).canSubmit(model), false);
  cleanup();
});
