import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { deleteUserImageHistory, deleteUserVideoHistory } =
  await import("../src/lib/history-delete.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// Minimal D1 stand-in keyed by table, honoring user_id scoping.
function fakeDb(tables) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              const table = sql.includes("image_tasks") ? "image_tasks"
                : sql.includes("wan_jobs") ? "wan_jobs" : "generation_tasks";
              const [id, userId] = args;
              const row = tables[table].find((r) => r.id === id && r.user_id === userId);
              return row ?? null;
            },
            async run() {
              const table = sql.includes("image_tasks") ? "image_tasks"
                : sql.includes("wan_jobs") ? "wan_jobs" : "generation_tasks";
              const [id, userId] = args;
              tables[table] = tables[table].filter((r) => !(r.id === id && r.user_id === userId));
              return { success: true };
            },
          };
        },
      };
    },
  };
}

test("图片删除：真删DB行+B2对象，刷新不回来", async () => {
  const tables = { image_tasks: [{ id: "t1", user_id: "u1", images_json: JSON.stringify(["b2:img/a.jpg", "https://x/y.jpg"]) }], wan_jobs: [], generation_tasks: [] };
  const deletedKeys = [];
  const store = { delete: async (k) => deletedKeys.push(k) };
  const r = await deleteUserImageHistory(fakeDb(tables), store, "u1", "t1");
  assert.equal(r.deleted, true);
  assert.deepEqual(deletedKeys, ["img/a.jpg"]);
  assert.equal(tables.image_tasks.length, 0);
});

test("图片删除：他人记录删不掉且不暴露，幂等", async () => {
  const tables = { image_tasks: [{ id: "t1", user_id: "u1", images_json: "[]" }], wan_jobs: [], generation_tasks: [] };
  const store = { delete: async () => { throw new Error("must not delete"); } };
  assert.equal((await deleteUserImageHistory(fakeDb(tables), store, "u2", "t1")).deleted, false);
  assert.equal(tables.image_tasks.length, 1);
  assert.equal((await deleteUserImageHistory(fakeDb(tables), store, "u1", "missing")).deleted, false);
});

test("视频删除：wan_jobs删行+mp4/json，generation_tasks删行，他人拒绝", async () => {
  const tables = {
    image_tasks: [],
    wan_jobs: [{ id: "w1", user_id: "u1" }],
    generation_tasks: [{ id: "g1", user_id: "u1" }],
  };
  const keys = [];
  const store = { delete: async (k) => keys.push(k) };
  assert.equal((await deleteUserVideoHistory(fakeDb(tables), store, "u2", "w1")).deleted, false);
  assert.equal(tables.wan_jobs.length, 1);
  assert.equal((await deleteUserVideoHistory(fakeDb(tables), store, "u1", "w1")).deleted, true);
  assert.deepEqual(keys, ["w1.mp4", "w1.json"]);
  assert.equal((await deleteUserVideoHistory(fakeDb(tables), store, "u1", "g1")).deleted, true);
  assert.equal(tables.generation_tasks.length, 0);
  assert.equal((await deleteUserVideoHistory(fakeDb(tables), store, "u1", "w1")).deleted, false);
});

test("删除接口鉴权：未登录401、缺id400、本人作用域", () => {
  for (const p of ["src/app/api/image/history/route.ts", "src/app/api/history/route.ts"]) {
    const s = read(p);
    assert.match(s, /handleDELETE/);
    assert.match(s, /status: 401/);
    assert.match(s, /status: 400/);
    assert.match(s, /user\.id, id/);
    assert.match(s, /export const DELETE = privateApi\(handleDELETE\)/);
  }
});

test("前端：删除二次确认+即时移除，灯箱缩放/关闭/视频controls", () => {
  const img = read("src/app/image/page.tsx");
  assert.match(img, /window\.confirm\("删除这条生成记录/);
  assert.match(img, /method: "DELETE"/);
  assert.match(img, /setPreview\(\{ kind: "image"/);
  const vid = read("src/app/page.tsx");
  assert.match(vid, /window\.confirm\("删除这条生成记录/);
  assert.match(vid, /\/api\/history\?id=/);
  assert.match(vid, /放大播放/);
  const lb = read("src/components/Lightbox.tsx");
  assert.match(lb, /onWheel/);
  assert.match(lb, /onDoubleClick/);
  assert.match(lb, /Escape/);
  assert.match(lb, /controls autoPlay/);
  assert.match(lb, /max-h-\[92vh\]/);
});
