import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateCanvasSyncBody, CANVAS_SYNC_MAX_BYTES } from "../src/lib/canvas-sync.ts";

const route = readFileSync("src/app/api/canvas/projects/route.ts", "utf8");
const page = readFileSync("src/app/canvas/page.tsx", "utf8");
const migration = readFileSync("migrations/0032_canvas_projects.sql", "utf8");

const goodState = {
  nodes: [{ id: "n1", kind: "text", x: 0, y: 0, data: { text: "hi" } }],
  edges: [],
  viewport: { x: 0, y: 0, k: 1 },
  projectName: "项目A",
};

test("sync body validates and serializes export-format data", () => {
  const r = validateCanvasSyncBody({ id: "default", state: goodState, baseVersion: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.payload.name, "项目A");
  assert.match(r.payload.data, /keylife-canvas-project/);
});

test("sync body rejects bad id/version/shape", () => {
  assert.equal(validateCanvasSyncBody({ id: "../x", state: goodState, baseVersion: 0 }).ok, false);
  assert.equal(validateCanvasSyncBody({ id: "default", state: goodState, baseVersion: -1 }).ok, false);
  assert.equal(validateCanvasSyncBody({ id: "default", state: { nodes: "x" }, baseVersion: 0 }).ok, false);
  assert.equal(validateCanvasSyncBody(null).ok, false);
});

test("sync body enforces size cap", () => {
  const big = { ...goodState, nodes: [{ id: "n1", kind: "text", x: 0, y: 0, data: { text: "x".repeat(CANVAS_SYNC_MAX_BYTES) } }] };
  const r = validateCanvasSyncBody({ id: "default", state: big, baseVersion: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.status, 413);
});

test("migration creates per-account canvas_projects with version", () => {
  assert.match(migration, /CREATE TABLE canvas_projects/);
  assert.match(migration, /PRIMARY KEY\(user_id,id\)/);
  assert.match(migration, /version INTEGER/);
});

test("route is auth-gated, owner-scoped, optimistic concurrency", () => {
  assert.match(route, /getCurrentUser/);
  assert.match(route, /status: 401/);
  assert.match(route, /WHERE user_id=\? AND id=\?/);
  assert.match(route, /version=\?/);
  assert.match(route, /status: 409/);
  assert.match(route, /conflict: true/);
});

test("frontend pulls on login, debounces upload, conflict is user-chosen", () => {
  assert.match(page, /\/api\/canvas\/projects\?id=default/);
  assert.match(page, /用云端/);
  assert.match(page, /用本地覆盖云端/);
  assert.match(page, /云同步失败，保留本地/);
  assert.match(page, /登录后云同步/);
});
