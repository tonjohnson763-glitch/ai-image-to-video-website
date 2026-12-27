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


// Project-owned valid 1s 64x64 MP4 (ffmpeg lavfi), no user content.
const mp4 = Buffer.from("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", "base64");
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
