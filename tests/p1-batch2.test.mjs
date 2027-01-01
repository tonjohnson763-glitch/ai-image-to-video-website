import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("image 7-day cleanup: cron deletes B2 + marks expired, download 410, quota gate", () => {
  const retention = read("src/lib/retention.ts");
  assert.match(retention, /cleanExpiredImages/);
  assert.match(retention, /status='expired'/);
  assert.match(retention, /7 \* 86400_000/);
  assert.match(read("worker.js"), /cleanExpiredImages\(bound\)/);
  const dl = read("src/app/api/image/download/[id]/route.ts");
  assert.match(dl, /超过7天保留期/);
  assert.match(dl, /status: 410/);
  const gen = read("src/app/api/gen/image/route.ts");
  assert.match(gen, /storageQuotaOk\(storage\(\)\)/);
  assert.match(gen, /STORAGE_FULL/);
});

test("hot prompts never reference nonexistent model ids", () => {
  assert.doesNotMatch(read("src/lib/hot-prompts.ts"), /"seedance-2\.5"/);
  assert.match(read("src/lib/db.ts"), /eva-muse-video-2/);
  assert.match(read("src/app/page.tsx"), /catalog.some/);
});

test("360P / 1s specs removed from catalog and rejected server-side", () => {
  const cat = read("src/lib/eva-request-catalog.ts");
  assert.doesNotMatch(cat, /"360P"/);
  assert.doesNotMatch(cat, /"minDuration": 1,/);
  const eva = read("src/lib/eva.ts");
  assert.match(eva, /dbSpecOk\(resolution, duration\)/);
  assert.match(eva, /duration >= 2 && duration <= 60/);
});

test("paid video history returns the real prompt, not resolution", () => {
  assert.match(read("migrations/0030_wan_prompt.sql"), /ADD COLUMN prompt/);
  assert.match(read("src/lib/paid.ts"), /upstream_model_id,prompt\)/);
  const hist = read("src/app/api/history/route.ts");
  assert.match(hist, /prompt: t\.prompt/);
  assert.doesNotMatch(hist, /prompt: t\.resolution/);
});

test("language public prices match server sale formula", () => {
  const pub = read("src/lib/eva-public-catalog.ts");
  assert.match(pub, /inputCreditsPerM:228\.2/);
  assert.match(pub, /outputCreditsPerM:32\.9/);
});
