import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { canvasPayload, validateCanvasSyncBody, CANVAS_SYNC_WARNING_BYTES } from "../src/lib/canvas-sync.ts";
import { parseCanvasImport } from "../src/lib/canvas-history.ts";
import { canvasReplica } from "../src/lib/canvas-replica.ts";
import { canvasGestures } from "../src/lib/canvas-gestures.ts";
import { withDeadline } from "../src/lib/generation-client.ts";

function project(bytes, count = 1) {
  const nodes = Array.from({ length: count }, (_, i) =>
    ({ id: String(i), kind: "audio", x: i, y: 0, data: { audioDataUrl: "data:audio/mp3;base64," } }));
  const state = { nodes, edges: [], viewport: { x: 0, y: 0, k: 1 }, projectName: "测试🎧" };
  nodes[0].data.audioDataUrl += "A".repeat(bytes - Buffer.byteLength(canvasPayload(state).data));
  return state;
}

test("UTF-8 export boundary and 50/100 node audio round trips", () => {
  assert.equal(CANVAS_SYNC_WARNING_BYTES, 1520000);
  for (const bytes of [1800000, 1900000, 1900001, 2100000, 11000000]) {
    const state = project(bytes, bytes === 1800000 ? 50 : 100);
    const payload = canvasPayload(state);
    assert.equal(payload.bytes, bytes);
    assert.equal(payload.oversized, bytes > 1900000);
    const result = validateCanvasSyncBody({ id: "default", state, baseVersion: 2 });
    assert.equal(result.ok || result.status, bytes > 1900000 ? 413 : true);
    const parsed = parseCanvasImport(payload.data);
    assert.ok(parsed.ok);
    assert.ok(JSON.stringify(parsed.state.nodes) === JSON.stringify(state.nodes));
  }
});

test("legacy draft, blocked edits, shrink, offline recovery and second writer", async () => {
  let remote = { state: project(1950000), version: 3 };
  let offline = false;
  const writes = [], choices = [], accepted = [];
  const replica = () => canvasReplica({
    initial: {}, pristine: true, delay: 0, fingerprint: JSON.stringify,
    oversized: s => canvasPayload(s).oversized,
    read: async () => remote,
    write: async (state, base) => {
      writes.push(base);
      if (offline) throw Error("offline");
      if (base !== remote.version) return "conflict";
      remote = { state, version: base + 1 };
      return remote.version;
    },
    conflict: p => choices.push(p), accept: s => accepted.push(s), status() {},
  });
  const a = replica(), b = replica();
  await a.start(); await b.start();
  assert.equal(accepted[0], remote.state);
  for (const size of [2100000, 2200000]) {
    a.change(project(size)); await wait(20); await a.retry();
  }
  assert.deepEqual(writes, []);
  offline = true;
  const smaller = project(1800000);
  a.change(smaller); await wait(20);
  offline = false;
  await a.retry(); await wait(20);
  assert.equal(remote.state, smaller);
  b.change(project(1900000)); await wait(20);
  assert.equal(choices.at(-1), remote);
  assert.equal(remote.state, smaller);
  await b.resolve(false);
  assert.deepEqual(writes, [3, 3, 3, 4]);
  assert.equal(remote.version, 5);
  a.close(); b.close();
});

test("pan, moving pinch, remaining finger, drag, cancellation and capture fallback", () => {
  const frames = new Map();
  let id = 0;
  globalThis.requestAnimationFrame = cb => { frames.set(++id, cb); return id; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  try {
    let view = { x: 0, y: 0, k: 1 };
    const drags = [];
    const g = canvasGestures({ view: () => view, origin: () => ({ x: 10, y: 0 }),
      pan: v => { view = v; }, drag: (...args) => drags.push(args) });
    const p = (pointerId, clientX) => ({ pointerId, clientX, clientY: 0 });
    g.down(p(1, 10), {});
    g.move(p(1, 20));
    g.down(p(2, 40), { setPointerCapture() { throw Error(); } });
    assert.equal(view.x, 10);
    g.move(p(1, 30)); g.move(p(2, 70));
    assert.equal(view.k, 1);
    assert.equal(frames.size, 1);
    const draw = frames.get(id);
    frames.delete(id);
    draw();
    g.end(p(2, 70));
    assert.deepEqual(view, { x: 20, y: 0, k: 2 });
    g.move(p(1, 35)); g.end(p(1, 35));
    assert.equal(view.x, 25);
    g.down(p(3, 20), {}, { id: "a", x: 5, y: 0 });
    g.move(p(3, 30)); g.move(p(3, 40)); g.end(p(3, 40));
    assert.deepEqual(drags, [[{ id: "a", x: 5, y: 0, moved: false }, 10, 0]]);
    g.down(p(4, 5), {}); g.move(p(4, 10)); g.reset(); g.move(p(4, 30));
    assert.equal(frames.size, 0);
  } finally {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});

test("owner cancellation without AbortSignal.any", async () => {
  const any = AbortSignal.any;
  try {
    AbortSignal.any = undefined;
    const owner = new AbortController();
    await withDeadline(500, owner.signal, async signal => {
      assert.equal(signal.aborted, false);
      owner.abort();
      assert.equal(signal.aborted, true);
    });
  } finally { AbortSignal.any = any; }
});
