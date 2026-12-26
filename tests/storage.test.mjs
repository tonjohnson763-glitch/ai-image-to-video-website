import test from "node:test";
import assert from "node:assert/strict";
import { Sha256 } from "@aws-crypto/sha256-js";
import { HttpRequest } from "@smithy/protocol-http";
import { SignatureV4, getCanonicalQuery } from "@smithy/signature-v4";
import { b2Config, b2Storage, signedB2Request, storageFromEnv, storageQuotaOk } from "../src/lib/storage.ts";

// No network or ambient credentials. Compare the actual wire request against
// the AWS SDK signer at the exact same instant, without logging authorization.
const env = {
  B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com/",
  B2_REGION: "us-east-005",
  B2_BUCKET: "test-bucket",
  B2_KEY_ID: crypto.randomUUID(),
  B2_APPLICATION_KEY: crypto.randomUUID(),
  B2_SOFT_LIMIT_BYTES: "10",
};
const cfg = b2Config(env);
const signer = new SignatureV4({
  service: "s3",
  region: cfg.region,
  credentials: { accessKeyId: cfg.keyId, secretAccessKey: cfg.appKey },
  sha256: Sha256,
  uriEscapePath: false,
});

function referenceStore(respond) {
  return b2Storage(cfg, async (url, options) => {
    const u = new URL(url);
    const { authorization, ...headers } = options.headers;
    const request = new HttpRequest({
      method: options.method, protocol: u.protocol, hostname: u.hostname,
      path: u.pathname, headers, query: Object.fromEntries(u.searchParams), body: options.body,
    });
    const signingDate = new Date(headers["x-amz-date"].replace(
      /^(....)(..)(..)T(..)(..)(..)Z$/, "$1-$2-$3T$4:$5:$6Z",
    ));
    assert.equal(u.search.slice(1), getCanonicalQuery(request));
    const signed = await signer.sign(request, { signingDate });
    assert.ok(signed.headers.authorization === authorization, "SDK signature mismatch");
    return respond(u, options);
  });
}

function page(next, size = 4) {
  return new Response("<ListBucketResult xmlns='http://s3.amazonaws.com/doc/2006-03-01/'>" +
    "<IsTruncated>" + Boolean(next) + "</IsTruncated>" +
    (next ? "<NextContinuationToken>" + next + "</NextContinuationToken>" : "") +
    "<Contents><Key>目录/a&amp;b&#x2B;1</Key><LastModified>2026-01-01T00:00:00Z</LastModified>" +
    "<Size>" + size + "</Size></Contents></ListBucketResult>");
}

test("legacy encoded query input normalizes plus, escaped values and duplicate names", async () => {
  const { url } = await signedB2Request(cfg, "GET", "", undefined,
    "?prefix=z&max-keys=2&continuation-token=+%2F%3D%252B&prefix=a%20b");
  assert.equal(new URL(url).search, "?continuation-token=%2B%2F%3D%252B&max-keys=2&prefix=a%20b&prefix=z");
});

test("ListObjectsV2 signs three pages with opaque cursors and prefix exactly once", async () => {
  const prefix = "目录/ a+b%2F=&!'()*~";
  const cursors = [undefined, "中 +/=%2B&!'()*~", "&amp;=="];
  const replies = ["中 +/=%2B&amp;!&apos;()*~", "&amp;amp;==", null];
  let calls = 0;
  const store = referenceStore((u) => {
    const token = cursors[calls];
    assert.deepEqual(Object.fromEntries(u.searchParams), {
      "list-type": "2", "max-keys": "1", prefix, ...(token && { "continuation-token": token }),
    });
    if (token) assert.ok(u.search.startsWith("?continuation-token="));
    return page(replies[calls++]);
  });
  let cursor;
  for (let i = 0; i < 3; i++) {
    const result = await store.list({ limit: 1, prefix, cursor });
    assert.equal(result.objects[0].key, "目录/a&b+1");
    assert.equal(result.truncated, i < 2);
    cursor = result.cursor;
    assert.equal(cursor, cursors[i + 1]);
  }
  assert.equal(calls, 3);
});

test("single page and object methods match SDK, preserve paths, bodies and 404 semantics", async () => {
  const key = "目录/a b+c%2F!'()*~";
  let data;
  const store = referenceStore((u, { method, body }) => {
    if (u.search) {
      assert.equal(u.search, "?list-type=2&max-keys=6");
      return page(null);
    }
    assert.equal(u.pathname, "/test-bucket/%E7%9B%AE%E5%BD%95/a%20b%2Bc%252F%21%27%28%29%2A~");
    if (method === "PUT") {
      data = body;
      return new Response(null);
    }
    if (!data) return new Response(null, { status: 404 });
    if (method === "HEAD") return new Response(null, { headers: { "content-length": String(data.length) } });
    if (method === "GET") return new Response(data);
    assert.equal(method, "DELETE");
    data = undefined;
    return new Response(null, { status: 204 });
  });
  assert.equal((await store.list({ limit: 6 })).truncated, false);
  await store.put(key, "abc");
  assert.deepEqual(await store.head(key), { size: 3 });
  assert.equal(await (await store.get(key)).text(), "abc");
  await store.delete(key);
  assert.equal(await store.head(key), null);
  assert.equal(await store.get(key), null);
  await store.delete(key);
});

test("quota includes later pages, rejects unknown usage and stops at the limit", async () => {
  for (const [size, allowed] of [[5, true], [6, false], [null, false]]) {
    let calls = 0;
    const store = referenceStore((u) => {
      calls++;
      if (calls === 1) return page("+/=");
      assert.equal(u.searchParams.get("continuation-token"), "+/=");
      return size === null ? new Response(null, { status: 403 }) : page(null, size);
    });
    assert.equal(await storageQuotaOk(store), allowed);
    assert.equal(calls, 2);
  }
});

test("list fails closed on errors, incomplete XML and missing or repeating cursors", async () => {
  for (const [response, error] of [
    [new Response(null, { status: 503 }), /storage_list_503/],
    [new Response("<Error/>"), /storage_list_format/],
    [new Response("<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>1</KeyCount></ListBucketResult>"), /storage_list_format/],
    [new Response("<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>"), /storage_list_cursor/],
    [new Response("<ListBucketResult><IsTruncated>false</IsTruncated><Contents></Contents></ListBucketResult>"), /storage_list_object/],
    [page("same"), /storage_list_cursor/],
  ]) {
    await assert.rejects(referenceStore(() => response).list({ limit: 1, cursor: "same" }), error);
  }
});

test("Worker storage uses one environment, honors R2 override and rejects incomplete settings", async (t) => {
  const VIDEOS = {};
  assert.equal(storageFromEnv({ ...env, VIDEOS }), VIDEOS);
  assert.equal(storageFromEnv({ ...env, B2_KEY_ID: undefined }), null);
  assert.equal(storageFromEnv({ ...env, B2_ENDPOINT: env.B2_ENDPOINT + "?query=1" }), null);
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(new URL(url).host, "s3.us-east-005.backblazeb2.com");
    return page(null, 10);
  });
  const store = storageFromEnv(env);
  assert.equal((await store.list({ limit: 1 })).objects.length, 1);
  assert.equal(await storageQuotaOk(store), false);
});

test("B2 endpoint allowlist, region agreement, timeout and 8GB default (E-5)", async () => {
  const { b2SoftLimitBytes } = await import("../src/lib/storage.ts");
  assert.equal(b2SoftLimitBytes({}), 8_000_000_000);
  assert.equal(cfg.softLimitBytes, 10);
  for (const bad of [
    { B2_ENDPOINT: "https://storage.example.invalid" },
    { B2_ENDPOINT: "http://s3.us-east-005.backblazeb2.com" },
    { B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com:8443" },
    { B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com/path" },
    { B2_ENDPOINT: "https://user:pass@s3.us-east-005.backblazeb2.com" },
    { B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com.evil.example" },
    { B2_REGION: "us-west-004" },
    { B2_BUCKET: "Bad_Bucket" },
  ]) assert.equal(b2Config({ ...env, ...bad }), null, JSON.stringify(bad));
  // Every B2 call carries a hard timeout signal and refuses redirects.
  let seen;
  const store = b2Storage(cfg, async (url, options) => { seen = options; return new Response("x"); });
  await store.get("xp-a.mp4");
  assert.equal(seen.redirect, "manual");
  assert.ok(seen.signal instanceof AbortSignal);
  // 8GB boundary: at the limit new orders stop, just under they pass.
  const atLimit = { softLimitBytes: 8_000_000_000, list: async () => ({
    objects: [{ key: "a", uploaded: new Date(), size: 8_000_000_000 }], truncated: false }) };
  assert.equal(await storageQuotaOk(atLimit), false);
  const under = { softLimitBytes: 8_000_000_000, list: async () => ({
    objects: [{ key: "a", uploaded: new Date(), size: 7_999_999_999 }], truncated: false }) };
  assert.equal(await storageQuotaOk(under), true);
});
