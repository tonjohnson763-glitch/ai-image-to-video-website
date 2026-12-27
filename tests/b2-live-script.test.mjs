import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runB2LiveTest } from "../scripts/b2-live-test.mjs";

const run = promisify(execFile);
const cfg = { endpoint: "https://s3.us-east-005.backblazeb2.com", bucket: "keylife-videos" };
const anon403 = async () => new Response(null, { status: 403 });

// In-memory store with the exact ObjectStore.get() shape ({body,text()},
// no arrayBuffer) so the E-5.3 MP4-read regression is covered.
function fakeStore(opts = {}) {
  const files = new Map();
  const deleted = [];
  return {
    files, deleted,
    async put(k, v) { files.set(k, Buffer.isBuffer(v) ? Buffer.from(v) : Buffer.from(String(v))); },
    async get(k) {
      if (opts.getFails?.(k)) throw Error("storage_get_500");
      if (!files.has(k)) return null;
      let data = files.get(k);
      if (opts.corrupt?.(k)) { data = Buffer.from(data); data[data.length - 1] ^= 0xff; }
      const res = new Response(data);
      return { body: res.body, text: () => res.clone().text() };
    },
    headCalls: 0,
    async head() { this.headCalls++; throw Error("storage_head_403"); },
    async delete(k) {
      deleted.push(k);
      if (opts.deleteFails?.(k)) throw Error("storage_delete_500");
      files.delete(k);
    },
    async list({ limit, cursor, prefix }) {
      if (opts.listFails) throw Error("storage_list_500");
      const keys = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + limit);
      const truncated = start + limit < keys.length;
      return {
        objects: page.map((key) => ({ key, uploaded: new Date(), size: files.get(key).length })),
        truncated, cursor: truncated ? String(start + limit) : undefined,
      };
    },
  };
}
const quiet = { log: () => {}, errorLog: () => {} };

test("b2 script guards refuse without switch / test credentials / prod-only credentials", async () => {
  const secret = "prod-secret-must-not-print";
  for (const env of [
    {},
    { B2_LIVE_TEST: "1" },
    { B2_LIVE_TEST: "1", B2_KEY_ID: "prod-id", B2_APPLICATION_KEY: secret,
      B2_ENDPOINT: cfg.endpoint, B2_BUCKET: cfg.bucket },
  ]) {
    const e = await run(process.execPath, ["scripts/b2-live-test.mjs"], {
      env: { PATH: process.env.PATH, ...env },
    }).catch((err) => err);
    assert.equal(e.code, 2);
    assert.ok(!String(e.stdout + e.stderr).includes(secret), "credentials must not be logged");
  }
});

test("b2 live runner: MP4 read-back, pagination, cleanup all 16", async () => {
  const store = fakeStore();
  const r = await runB2LiveTest({ store, cfg, fetchFn: anon403, ...quiet });
  assert.equal(r.exitCode, 0);
  assert.equal(store.files.size, 0);
  assert.equal(new Set(store.deleted).size, 16);
  assert.equal(store.headCalls, 0, "core acceptance must not depend on HEAD");
});

test("b2 live runner: HEAD 403 key still passes via GET/LIST (E-5.4.1)", async () => {
  const store = fakeStore();
  const r = await runB2LiveTest({ store, cfg, fetchFn: anon403, ...quiet });
  assert.equal(r.exitCode, 0);
  assert.equal(store.headCalls, 0);
  assert.equal(store.files.size, 0);
});

test("b2 live runner: corrupted MP4 fails but still cleans up", async () => {
  const store = fakeStore({ corrupt: (k) => k.endsWith("probe.mp4") });
  const r = await runB2LiveTest({ store, cfg, fetchFn: anon403, ...quiet });
  assert.equal(r.exitCode, 1);
  assert.equal(store.files.size, 0);
});

test("b2 live runner: MP4 get failure and pagination failure clean up", async () => {
  for (const opts of [{ getFails: (k) => k.endsWith("probe.mp4") }, { listFails: true }]) {
    const store = fakeStore(opts);
    const r = await runB2LiveTest({ store, cfg, fetchFn: anon403, ...quiet });
    assert.equal(r.exitCode, 1);
    assert.equal(store.files.size, 0);
  }
});

test("b2 live runner: one delete failure does not skip other objects, exit nonzero", async () => {
  const store = fakeStore({ deleteFails: (k) => k.endsWith("03.json") });
  const r = await runB2LiveTest({ store, cfg, fetchFn: anon403, ...quiet });
  assert.equal(r.exitCode, 1);
  assert.ok(r.cleanupErrors.length > 0);
  assert.equal(new Set(store.deleted).size, 16, "every object attempted");
  assert.equal(store.files.size, 1, "only the failing object remains");
});
