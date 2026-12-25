// Real Backblaze B2 isolated acceptance (E-5). NOT run in CI/package tests.
// Guards: refuses to touch the network unless B2_LIVE_TEST=1 AND all B2_*
// credentials are present in the environment (never argv, never logged).
// Uses only dedicated objects under keylife-e5-test/ and deletes them after.
// Usage (Jordan fills a restricted temporary key via a secret UI first):
//   B2_LIVE_TEST=1 B2_ENDPOINT=... B2_BUCKET=keylife-videos \
//   B2_KEY_ID=... B2_APPLICATION_KEY=... node scripts/b2-live-test.mjs
import assert from "node:assert/strict";
import { b2Config, b2Storage } from "../src/lib/storage.ts";

if (process.env.B2_LIVE_TEST !== "1") {
  console.error("refused: set B2_LIVE_TEST=1 to run the real B2 test");
  process.exit(2);
}
const cfg = b2Config(process.env);
if (!cfg) {
  console.error("refused: B2_ENDPOINT/B2_BUCKET/B2_KEY_ID/B2_APPLICATION_KEY missing or invalid");
  process.exit(2);
}
const store = b2Storage(cfg);
const prefix = "keylife-e5-test/" + crypto.randomUUID() + "/";
const keys = Array.from({ length: 15 }, (_, i) => prefix + String(i).padStart(2, "0") + ".json");
try {
  for (const [i, key] of keys.entries())
    await store.put(key, JSON.stringify({ i, probe: "keylife-e5" }));
  const mp4 = new Uint8Array(64);
  mp4.set(new TextEncoder().encode("0000ftypisom"));
  await store.put(prefix + "probe.mp4", mp4);
  assert.deepEqual(await store.head(keys[0]), { size: (await (await store.get(keys[0])).text()).length });
  assert.equal(JSON.parse(await (await store.get(keys[14])).text()).i, 14);
  // Pagination: 16 objects, page size 6 -> at least 3 pages, no repeats.
  const seen = new Set();
  let cursor, pages = 0;
  do {
    const page = await store.list({ limit: 6, cursor, prefix });
    pages++;
    for (const o of page.objects) {
      assert.ok(o.key.startsWith(prefix), o.key);
      assert.ok(!seen.has(o.key), "duplicate " + o.key);
      seen.add(o.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  assert.ok(pages >= 3, "pages=" + pages);
  assert.equal(seen.size, 16);
  // Anonymous read of the private bucket must be refused.
  const anon = await fetch(cfg.endpoint + "/" + cfg.bucket + "/" + keys[0],
    { redirect: "manual", signal: AbortSignal.timeout(15000) });
  assert.ok([401, 403].includes(anon.status), "anonymous status " + anon.status);
  console.log("B2 live OK: 16 objects,", pages, "pages, anonymous refused");
} finally {
  for (const key of [...keys, prefix + "probe.mp4"])
    await store.delete(key).catch(() => {});
  for (const key of keys) {
    await store.delete(key); // repeat delete is a no-op
    assert.equal(await store.head(key), null);
  }
  console.log("B2 live cleanup OK: test objects deleted");
}
