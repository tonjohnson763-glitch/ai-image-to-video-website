import { checkVideoRange } from "./video-range.mjs";
// Full Worker package acceptance for the launch architecture (E-5):
// XuanShu (simulated upstream, no paid call) + Backblaze B2 (simulated
// S3 endpoint, no real bucket). No R2 binding: storage must resolve to B2.
// Also proves the E-5 split end-to-end: disabling one XuanShu model blocks
// only its new orders; history/download and the other model keep working.
import { Miniflare, convertV4MiniflareOptions, Response } from "miniflare";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import sharp from "sharp";

const local = JSON.parse(readFileSync("wrangler.local.json"));
const frame = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#5199ae" } })
  .png().toBuffer();
const movie = execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi",
  "-i", "color=c=teal:s=640x480:d=5", "-an", "-c:v", "libx264", "-threads", "1",
  "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"]);
const bundle = await build({
  entryPoints: ["worker.js"], write: false, metafile: true, bundle: true,
  platform: "node", format: "esm", external: ["cloudflare:*"],
  banner: { js: 'import {createRequire} from "node:module";const require=createRequire("/worker.js");' },
  define: { __KEYLIFE_OFFLINE_PACKAGE__: "true" },
});
const root = mkdtempSync(join(tmpdir(), "keylife-xpivot-b2-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const cfg = { name: local.name, compatibility_date: local.compatibility_date,
  compatibility_flags: local.compatibility_flags, d1_databases: local.d1_databases,
  main: resolve("worker.js") };
const configPath = join(root, "wrangler.json");
writeFileSync(configPath, JSON.stringify(cfg));
mkdirSync(join(root, "migrations"));
for (const file of readdirSync("migrations").filter((n) => n.endsWith(".sql")))
  copyFileSync(join("migrations", file), join(root, "migrations", file));
execFileSync("node_modules/.bin/wrangler",
  ["d1", "migrations", "apply", "DB", "--local", "--config", configPath, "--persist-to", root],
  { env: { HOME: root, PATH: process.env.PATH, CI: "true", WRANGLER_SEND_METRICS: "false" } });

// Simulated B2 bucket + simulated XuanShu upstream.
const bucket = new Map(); // key -> {bytes, uploaded}
let submits = 0, polls = 0, b2Calls = 0;
const xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
async function outbound(req) {
  if (req.url === "https://api.resend.com/emails") {
    const { to, text } = await req.json();
    inbox.set(to[0], text.match(/\d{6}/)[0]);
    return Response.json({id:"fixture"});
  }

  const url = new URL(req.url);
  if (url.hostname === "s3.us-east-005.backblazeb2.com") {
    b2Calls++;
    assert.ok((req.headers.get("authorization") ?? "").startsWith("AWS4-HMAC-SHA256 Credential=test-key/"),
      "B2 request must be SigV4 signed");
    const parts = url.pathname.split("/").slice(1).map(decodeURIComponent);
    assert.equal(parts[0], "keylife-videos");
    const key = parts.slice(1).join("/");
    if (req.method === "PUT") {
      bucket.set(key, { bytes: Buffer.from(await req.arrayBuffer()), uploaded: new Date() });
      return new Response(null, { status: 200 });
    }
    if (req.method === "DELETE") { bucket.delete(key); return new Response(null, { status: 204 }); }
    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const limit = Number(url.searchParams.get("max-keys") ?? 1000);
      const start = Number(url.searchParams.get("continuation-token") ?? 0);
      const all = [...bucket.entries()].filter(([k]) => k.startsWith(prefix)).sort();
      const pageItems = all.slice(start, start + limit);
      const truncated = start + limit < all.length;
      return new Response("<ListBucketResult><IsTruncated>" + truncated + "</IsTruncated>" +
        (truncated ? "<NextContinuationToken>" + (start + limit) + "</NextContinuationToken>" : "") +
        "<KeyCount>" + pageItems.length + "</KeyCount>" +
        pageItems.map(([k, v]) => "<Contents><Key>" + xmlEscape(k) + "</Key><LastModified>" +
          v.uploaded.toISOString() + "</LastModified><Size>" + v.bytes.length + "</Size></Contents>").join("") +
        "</ListBucketResult>", { headers: { "content-type": "application/xml" } });
    }
    const hit = bucket.get(key);
    if (!hit) return new Response(null, { status: 404 });
    if (req.method === "HEAD")
      return new Response(null, { headers: { "content-length": String(hit.bytes.length) } });
    const range = req.headers.get("range");
    if (range) {
      const size = hit.bytes.length;
      const [from, to] = range.slice(6).split("-");
      const start = from ? Number(from) : Math.max(0, size - Number(to));
      const end = from && to ? Math.min(size - 1, Number(to)) : size - 1;
      if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
      return new Response(hit.bytes.subarray(start, end + 1), { status: 206, headers: {
        "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1),
      } });
    }
    return new Response(hit.bytes, { headers: { "content-length": String(hit.bytes.length) } });
  }
  if (url.origin === "https://www.xpivot.top") {
    if (req.method === "POST" && url.pathname === "/v1/video/generations") {
      submits++;
      const body = await req.json();
      assert.ok(["seedance2.0-mini-sx-480p", "seedance2.0-sx-480p"].includes(body.model), body.model);
      assert.equal(body.duration, 5);
      return Response.json({ task_id: "sim-" + submits });
    }
    if (url.pathname === "/v.mp4")
      return new Response(movie, { headers: { "content-type": "video/mp4",
        "content-length": String(movie.length) } });
    polls++;
    return Response.json({ status: "completed", result_url: "https://www.xpivot.top/v.mp4" });
  }
  throw Error("unapproved outbound " + url.origin);
}

const admin = crypto.randomUUID(), password = "Test-" + crypto.randomUUID();
const mf = new Miniflare({
  ...convertV4MiniflareOptions({
    host: "127.0.0.1", port: 0, modules: true, script: bundle.outputFiles[0].text,
    compatibilityDate: local.compatibility_date, compatibilityFlags: local.compatibility_flags,
    assets: { directory: resolve(".open-next/assets"), binding: "ASSETS",
      routerConfig: { has_user_worker: true } },
    bindings: {
      RESEND_API_KEY: "fixture",
      ADMIN_SECRET: admin, PAID_ACCESS: "internal",
      PAID_INTERNAL_EMAILS: "xp-one@example.invalid",
      XPIVOT_ENABLED: "true", XPIVOT_ADMISSION: "open",
      XPIVOT_API_KEY: "simulated-key", XPIVOT_BASE_URL: "https://www.xpivot.top/v1",
      B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com", B2_BUCKET: "keylife-videos",
      B2_KEY_ID: "test-key", B2_APPLICATION_KEY: "test-secret",
    },
    d1Databases: { DB: local.d1_databases[0].database_id },
    queueProducers: { WAN_QUEUE: "local-only" },
    queueConsumers: { "local-only": { maxBatchSize: 1, maxBatchTimeout: 1 } },
    outboundService: outbound,
  }),
  cf: false, logRequests: false, resourcePersistencePath: join(root, "v3"),
});
const origin = (await mf.ready).origin;
const db = () => mf.getD1Database("DB");
const first = async (sql, ...v) => (await db()).prepare(sql).bind(...v).first();
async function request(path, status = 200, data, cookie = "", extra = {}) {
  const form = data instanceof FormData;
  const r = await fetch(origin + path, {
    method: data ? "POST" : "GET",
    headers: { origin, ...(cookie ? { cookie } : {}),
      ...(form ? {} : { "content-type": "application/json" }), ...extra },
    body: form ? data : data ? JSON.stringify(data) : undefined, redirect: "manual",
  });
  if (r.status !== status) throw Error(path + " expected " + status + " got " + r.status);
  return r;
}
const inbox = new Map();
async function account(name) {
  const email = name + "@example.invalid", login = { email, password };
  await request("/api/auth/register", 202, login);
  await request("/api/auth/login", 401, login);
  await request("/api/auth/resend-verification", 429, {email});
  const code = inbox.get(email);
  assert.match(code, /^\d{6}$/);
  assert.equal((await first("SELECT body_text FROM mail_jobs WHERE to_email=?", email)).body_text, "");
  const verified = await request("/api/auth/verify-email", 200, {...login, code});
  assert.equal(verified.headers.get("set-cookie"), null);
  await request("/api/auth/verify-email", 400, {...login, code});

  const res = await request("/api/auth/login", 200, login);
  return res.headers.get("set-cookie").split(";")[0];
}
function form(model) {
  const body = new FormData();
  body.set("image", new File([frame], "test.png", { type: "image/png" }));
  for (const [k, v] of Object.entries({ model, prompt: "blue field", mode: "xpivot",
    duration: 5, expectedCredits: 75 })) body.set(k, v);
  return body;
}
async function waitFor(id, state) {
  for (let n = 0; n < 140; n++) {
    const x = await first("SELECT state,reason FROM wan_jobs WHERE id=?", id);
    if (x?.state === state) return;
    if (x?.state === "unknown") throw Error("job review " + x.reason);
    await sleep(250);
  }
  throw Error("timeout waiting for " + state);
}
try {
  const a = await account("xp-one"), b = await account("xp-two");
  // Admin issues a 300-credit code; owner redeems.
  const loginRes = await request("/api/admin", 200, { action: "login" }, "",
    { "x-keylife-admin": "write", "x-admin-secret": admin });
  const adminCookie = loginRes.headers.get("set-cookie").split(";")[0];
  const code = (await (await request("/api/admin", 200,
    { action: "code-create", reason: "offline xpivot b2 test", credits: 300,
      requestId: crypto.randomUUID() }, adminCookie, { "x-keylife-admin": "write" })).json()).code;
  assert.ok(code);
  await request("/api/credits", 200, { code }, a);

  // Order 1: mini model through simulated XuanShu into simulated B2.
  const { id } = await (await request("/api/generate", 200,
    form("xpivot-seedance-mini-480"), a, { "idempotency-key": crypto.randomUUID() })).json();
  assert.ok(id.startsWith("xp-"));
  await waitFor(id, "polling");
  await (await mf.getQueueProducer("WAN_QUEUE")).send(id);
  await waitFor(id, "completed");
  assert.ok(bucket.has(id + ".mp4"), "video must land in B2");
  assert.ok(bucket.get(id + ".mp4").bytes.equals(movie));
  const item = (await (await request("/api/history", 200, null, a)).json()).items[0];
  assert.equal(item.id, id);
  const file = await request(item.videoUrl, 200, null, a);
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(movie));
  await request(item.videoUrl, 404, null, b);
  await checkVideoRange(request, item.videoUrl, movie, a, b);
  // Both accounts have zero frozen credits. Verify the actual job owner.
  assert.deepEqual(await first(
    "SELECT credits,frozen,ledger_available,ledger_frozen FROM credit_check WHERE id=(SELECT user_id FROM wan_jobs WHERE id=?)", id),
    { credits: 225, frozen: 0, ledger_available: 225, ledger_frozen: 0 });
  console.log("XuanShu sim -> Queue -> B2 sim -> settlement 225/0, owner 200 other 404 OK");

  // E-5 split: disable mini. History + download survive; mini new orders
  // are refused without freezing; the standard model still orders.
  await (await db()).prepare(
    "UPDATE model_prices SET enabled=0 WHERE model='xpivot-seedance-mini'").run();
  const items2 = (await (await request("/api/history", 200, null, a)).json()).items;
  assert.ok(items2.some((x) => x.id === id && x.videoUrl), "history survives model disable");
  const file2 = await request(item.videoUrl, 200, null, a);
  assert.ok(Buffer.from(await file2.arrayBuffer()).equals(movie));
  await request("/api/generate", 503, form("xpivot-seedance-mini-480"), a,
    { "idempotency-key": crypto.randomUUID() });
  assert.equal((await first("SELECT count(*) n FROM wan_jobs")).n, 1);
  assert.equal((await first("SELECT frozen FROM users WHERE email='xp-one@example.invalid'")).frozen, 0);
  const second = await (await request("/api/generate", 200,
    form("xpivot-seedance-480"), a, { "idempotency-key": crypto.randomUUID() })).json();
  await waitFor(second.id, "polling");
  await (await mf.getQueueProducer("WAN_QUEUE")).send(second.id);
  await waitFor(second.id, "completed");
  assert.ok(bucket.has(second.id + ".mp4"));
  assert.equal(submits, 2);
  assert.ok(polls >= 2 && b2Calls > 0);
  console.log("model disable split OK: history/download kept, disabled model 503 no freeze, other model completed");
} finally {
  await mf.dispose();
}
