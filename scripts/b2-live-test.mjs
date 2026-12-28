// Real Backblaze B2 isolated acceptance (E-5.2 hardened). NOT run in CI.
// Guards: B2_LIVE_TEST=1 AND test-only credentials B2_TEST_KEY_ID /
// B2_TEST_APPLICATION_KEY (restricted temporary key, bucket+prefix limited).
// Production B2_KEY_ID/B2_APPLICATION_KEY are never read or fallen back to.
// Usage:
//   B2_LIVE_TEST=1 B2_ENDPOINT=https://s3.<region>.backblazeb2.com \
//   B2_BUCKET=keylife-videos B2_TEST_KEY_ID=... B2_TEST_APPLICATION_KEY=... \
//   node scripts/b2-live-test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { b2Config, b2Storage } from "../src/lib/storage.ts";


// Synthetic probe bytes built in code (no opaque embedded blob):
// ftyp box + zero padding; test only checks round-trip sha/ftyp.
const mp4 = Buffer.concat([
  Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom", "ascii"),
  Buffer.alloc(1024),
]);
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
export async function runB2LiveTest({ store, cfg, fetchFn = fetch, log = console.log, errorLog = console.error, prefix = "keylife-e5-test/" + crypto.randomUUID() + "/" }) {
  const jsonKeys = Array.from({ length: 15 }, (_, i) => prefix + String(i).padStart(2, "0") + ".json");
  const mp4Key = prefix + "probe.mp4";
  const allKeys = [...jsonKeys, mp4Key];
  let failed = false;
  const cleanupErrors = [];
  try {
    for (const [i, key] of jsonKeys.entries())
      await store.put(key, JSON.stringify({ i, probe: "keylife-e5" }));
    await store.put(mp4Key, mp4);
    assert.equal(JSON.parse(await (await store.get(jsonKeys[0])).text()).i, 0);
    assert.equal(JSON.parse(await (await store.get(jsonKeys[14])).text()).i, 14);
    // MP4 read-back: GET bytes, SHA-256 and ftyp must all match. No HEAD:
    // bucket-only least-privilege key gets 403 on HeadObject (E-5.4).
    const file = await store.get(mp4Key);
    assert.ok(file?.body, "MP4 object missing");
    const back = Buffer.from(await new Response(file.body).arrayBuffer());
    assert.equal(back.length, mp4.length);
    assert.equal(sha(back), sha(mp4));
    assert.equal(back.subarray(4, 8).toString(), "ftyp");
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
        const expected = o.key === mp4Key ? mp4.length
          : JSON.stringify({ i: Number(o.key.slice(prefix.length, prefix.length + 2)), probe: "keylife-e5" }).length;
        assert.equal(o.size, expected, o.key + " size");
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    assert.ok(pages >= 3, "pages=" + pages);
    assert.equal(seen.size, 16);
    const anon = await fetchFn(cfg.endpoint + "/" + cfg.bucket + "/" + jsonKeys[0],
      { redirect: "manual", signal: AbortSignal.timeout(15000) });
    assert.ok([401, 403].includes(anon.status), "anonymous status " + anon.status);
    log("B2 live OK: 16 objects,", pages, "pages, MP4 sha256 match, anonymous refused");
  } catch (e) {
    failed = true;
    errorLog("B2 live FAILED:", e.message);
  } finally {
    // Cleanup all 16 objects (JSON + MP4 same standard). One failure must not
    // stop the rest; success is only reported when every object is confirmed gone.
    for (const key of allKeys) {
      try { await store.delete(key); } catch (e) { cleanupErrors.push(key + ": " + e.message); }
    }
    for (const key of allKeys) {
      try { await store.delete(key); } // repeat delete is a no-op
      catch (e) { cleanupErrors.push(key + ": verify " + e.message); }
    }
    try {
      // Scoped-prefix LIST proves cleanup; never HEAD, never whole bucket.
      let cursor; const remaining = [];
      do {
        const page = await store.list({ limit: 6, cursor, prefix });
        remaining.push(...page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      if (remaining.length) cleanupErrors.push("still present after delete: " + remaining.join(","));
    } catch (e) { cleanupErrors.push("cleanup list verify: " + e.message); }
    if (cleanupErrors.length) {
      failed = true;
      errorLog("B2 live cleanup FAILED:\n" + cleanupErrors.join("\n"));
    } else {
      log("B2 live cleanup OK: all 16 test objects confirmed deleted");
    }
  }
  return { failed, exitCode: failed ? 1 : 0, cleanupErrors };
}

async function main() {
  if (process.env.B2_LIVE_TEST !== "1") {
    console.error("refused: set B2_LIVE_TEST=1 to run the real B2 test");
    process.exit(2);
  }
  if (!process.env.B2_TEST_KEY_ID || !process.env.B2_TEST_APPLICATION_KEY) {
    console.error("refused: B2_TEST_KEY_ID/B2_TEST_APPLICATION_KEY required (production credentials are not accepted)");
    process.exit(2);
  }
  const cfg = b2Config({
    B2_ENDPOINT: process.env.B2_ENDPOINT,
    B2_BUCKET: process.env.B2_BUCKET,
    B2_REGION: process.env.B2_REGION,
    B2_KEY_ID: process.env.B2_TEST_KEY_ID,
    B2_APPLICATION_KEY: process.env.B2_TEST_APPLICATION_KEY,
  });
  if (!cfg) {
    console.error("refused: B2_ENDPOINT/B2_BUCKET/test credentials missing or invalid");
    process.exit(2);
  }
  const result = await runB2LiveTest({ store: b2Storage(cfg), cfg });
  process.exit(result.exitCode);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
