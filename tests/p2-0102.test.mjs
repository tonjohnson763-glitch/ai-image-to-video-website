import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { audioHold, settleAudio } from "../src/lib/audio-catalog.ts";
import { audioCatalog } from "../src/lib/eva-audio-catalog.ts";

test("Seed reserves 50% extra, settles actual usage within hold", () => {
  const seed = audioCatalog.find(m => m.protocol === "seed");
  const hold = audioHold(seed, "", 4);
  assert.equal(hold, 1.8);
  assert.equal(settleAudio(seed, hold, 4), 1.2);
  assert.equal(settleAudio(seed, hold, 7), hold);
  assert.equal(audioHold(seed, "", 1), 0.5);
  assert.equal(settleAudio(seed, hold), null);
});

test("ops replay preserves links, closes existing tasks and skips excluded PRs", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0034_admin_ops.sql","utf8"));
  db.exec("INSERT INTO ops_todos(id,code,title,created_at,updated_at) VALUES('existing','PR-181','历史','a','a')");
  const sql = readFileSync("scripts/ops-backfill-20270102.sql","utf8");
  db.exec(sql);
  db.exec(sql);
  const rows = db.prepare("SELECT code FROM ops_todos t JOIN ops_changelog c ON c.todo_id=t.id WHERE status='done' AND completed_at IS NOT NULL ORDER BY code").all();
  assert.deepEqual(rows.map(r => Number(r.code.slice(3))), [
    ...Array.from({length:34}, (_,i) => i+146).filter(n => n !== 158),181,182,183,189,190,191,192,193
  ]);
  assert.equal(db.prepare("SELECT version FROM ops_todos WHERE id='existing'").get().version, 2);
  db.close();
});

test("Worker revalidates HTML only and respects no-store", async () => {
  const source = readFileSync("worker.js","utf8").slice(0,readFileSync("worker.js","utf8").indexOf("export default worker"))
    .replace(/^(import|export).*$/gm, "");
  for (const [type, cache, expected] of [
    ["text/html; charset=utf-8", "public, max-age=86400", "private, no-cache, max-age=0, must-revalidate"],
    ["text/html", "no-store", "no-store"],
    ["text/javascript", "public, immutable", "public, immutable"]
  ]) {
    const worker = Function("app", source + "\nreturn worker")({
      fetch: () => new Response("body", { headers: { "content-type": type, "cache-control": cache } })
    });
    const response = await worker.fetch(new Request("https://example.org/"));
    assert.equal(response.headers.get("cache-control"), expected);
    assert.equal(await response.text(), "body");
  }
});
