// Real OpenNext server, middleware, app routes and assets. Only provider egress is simulated.
import { Miniflare, convertV4MiniflareOptions, Response } from "miniflare";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
const cfg = JSON.parse(readFileSync("wrangler.local.json"));
const root = mkdtempSync(join(tmpdir(), "keylife-package-"));
const browser = process.argv.includes("--browser");
const admin = crypto.randomUUID(),
  password = crypto.randomUUID() + "A1!";
const frame = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#5199ae" } })
  .png()
  .toBuffer();
const movie = execFileSync("ffmpeg", [
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "color=c=teal:s=640x480:d=5",
  "-an",
  "-c:v",
  "libx264",
  "-threads",
  "1",
  "-movflags",
  "frag_keyframe+empty_moov",
  "-f",
  "mp4",
  "pipe:1",
]);
const bundle = await build({
  entryPoints: ["worker.js"],
  write: false,
  metafile: true,
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["cloudflare:*"],
  banner: { js: 'import {createRequire} from "node:module";const require=createRequire("/worker.js");' },
  define: { __KEYLIFE_OFFLINE_PACKAGE__: "true" },
});
for (const name of [
  ".open-next/worker.js",
  ".open-next/server-functions/default/handler.mjs",
  ".open-next/middleware/handler.mjs",
  "worker.js",
])
  assert.ok(bundle.metafile.inputs[name], name);
console.log(
  "OpenNext full bundle",
  bundle.outputFiles[0].contents.length,
  "bytes: fetch + queue + scheduled",
);
assert.equal(cfg.d1_databases[0].database_name, "local-only");
execFileSync(
  "node_modules/.bin/wrangler",
  [
    "d1",
    "migrations",
    "apply",
    "DB",
    "--local",
    "--config",
    "wrangler.local.json",
    "--persist-to",
    root,
  ],
  { env: { HOME: root, PATH: process.env.PATH, CI: "true", WRANGLER_SEND_METRICS: "false" } },
);
let defer = false,
  posts = 0,
  polls = 0,
  copies = 0,
  frames = 0;
const options = () => ({
  ...convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: browser ? 8976 : 0,
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: cfg.compatibility_date,
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      directory: resolve(".open-next/assets"),
      binding: "ASSETS",
      routerConfig: { has_user_worker: true },
    },
    bindings: { ADMIN_SECRET: admin, DASHSCOPE_API_KEY: "mock", DASHSCOPE_WORKSPACE_ID: "ws-test" },
    d1Databases: { DB: cfg.d1_databases[0].database_id },
    r2Buckets: ["VIDEOS"],
    queueProducers: { WAN_QUEUE: "local-only" },
    queueConsumers: { "local-only": { maxBatchSize: defer ? 50 : 1, maxBatchTimeout: defer ? 60 : 1 } },
    outboundService: async (req) => {
      const url = new URL(req.url);
      if (url.origin === "https://video.invalid") {
        copies++;
        return new Response(movie, {
          headers: { "content-type": "video/mp4", "content-length": String(movie.length) },
        });
      }
      if (url.origin !== "https://ws-test.cn-hongkong.maas.aliyuncs.com")
        throw Error("unapproved outbound");
      if (req.method === "POST") {
        posts++;
        const body = await req.json();
        assert.equal(body.model, "happywan");
        assert.equal(body.parameters.duration, 5);
        const media = new URL(body.input.media[0].url);
        const input = await fetch(origin + media.pathname + media.search);
        if (input.status !== 200 || !Buffer.from(await input.arrayBuffer()).equals(frame))
          throw Error("frame inaccessible");
        frames++;
        return Response.json({ output: { task_id: "local-" + posts, task_status: "PENDING" } });
      }
      polls++;
      return Response.json({
        output: {
          task_id: url.pathname.split("/").pop(),
          task_status: "SUCCEEDED",
          video_url: "https://video.invalid/out",
        },
      });
    },
  }),
  cf: false,
  logRequests: false,
  resourcePersistencePath: join(root, "v3"),
});
let mf = new Miniflare(options()),
  origin = (await mf.ready).origin;
const db = () => mf.getD1Database("DB");
async function first(sql, ...values) {
  return (await db())
    .prepare(sql)
    .bind(...values)
    .first();
}
async function request(path, status = 200, data, cookie = "", extra = {}) {
  const form = data instanceof FormData;
  const r = await fetch(origin + path, {
    method: data ? "POST" : "GET",
    headers: {
      origin,
      ...(cookie ? { cookie } : {}),
      ...(form ? {} : { "content-type": "application/json" }),
      ...extra,
    },
    body: form ? data : data ? JSON.stringify(data) : undefined,
    redirect: "manual",
  });
  if (r.status !== status) throw Error(path.split("?")[0] + " expected " + status + " got " + r.status);
  if (path.startsWith("/api/")) assert.match(r.headers.get("cache-control") ?? "", /private, no-store/);
  return r;
}
async function account(name, check = false) {
  const email = name + "@example.invalid",
    login = { email, password };
  await request("/api/auth/register", 202, login);
  const signIn = async () => {
    const res = await request("/api/auth/login", 200, login);
    const value = res.headers.get("set-cookie");
    assert.ok(value?.includes("HttpOnly") && value.includes("Secure"));
    return value.split(";")[0];
  };
  if (check) {
    const session = await signIn();
    await request("/api/credits", 403, { code: "bad" }, session);
    await request("/api/generate", 403, form(), session);
  }
  const mail = await first("SELECT body_text FROM mail_jobs WHERE to_email=?", email);
  const token = mail?.body_text.match(/token=([a-f0-9]+)/)?.[1];
  assert.ok(token);
  await request("/api/auth/verify-email", 200, { token });
  return signIn();
}
function form() {
  const body = new FormData();
  body.set("image", new File([frame], "test.png", { type: "image/png" }));
  for (const [k, v] of Object.entries({
    model: "happywan",
    prompt: "blue field",
    mode: "real",
    duration: 5,
    expectedCredits: 75,
  }))
    body.set(k, v);
  return body;
}
let adminCookie = "";
const adminHeaders = { "x-keylife-admin": "write" };
const issue = {
  action: "code-create",
  reason: "offline test",
  credits: 300,
  requestId: crypto.randomUUID(),
};
const adminPost = (body, expected = 200, headers = adminHeaders) =>
  request("/api/admin", expected, body, adminCookie, headers);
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
  const home = await (await request("/")).text();
  const js = home.match(/src="(\/_next\/static\/[^"]+\.js)"/)?.[1];
  assert.ok(js);
  await request(js);
  await request("/assistant");
  await request("/admin");
  const mode = await (await request("/api/mode")).json();
  console.log("HTTP / /assistant /admin JS", mode.database, mode.mode);
  assert.equal(mode.providers.wan, true);
  assert.equal(mode.videoModels.find((x) => x.id === "happywan").credits5s, 75);
  const a = await account("localone", true),
    b = await account("localtwo");
  await request("/api/admin", 401);
  await request("/api/admin", 401, null, a);
  await request("/api/admin", 401, issue, a, adminHeaders);
  await adminPost({ action: "login" }, 401, { ...adminHeaders, "x-admin-secret": crypto.randomUUID() });
  const loginAdmin = async () => {
    const res = await adminPost({ action: "login" }, 200, { ...adminHeaders, "x-admin-secret": admin });
    const header = res.headers.get("set-cookie");
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) assert.ok(header?.includes(flag));
    adminCookie = header.split(";")[0];
    const page = await request("/api/admin", 200, null, adminCookie);
    assert.ok((await page.json()).overview);
  };
  await loginAdmin();
  await adminPost({action:"logout"});
  await request("/api/admin", 401, null, adminCookie);
  await adminPost(issue, 401);
  await loginAdmin();
  console.log("admin first visit, wrong secret, user isolation, login, logout and replay rejection OK");
  await adminPost(issue, 403, { ...adminHeaders, origin: "https://foreign.invalid" });
  await adminPost(issue, 403, {});
  const code = (await (await adminPost(issue)).json()).code;
  assert.ok(code);
  await request("/api/credits", 200, { code }, a);
  console.log("real cookies, email gate, verification, admin CSRF, issue and redemption OK");
  if (browser) {
    writeFileSync("/tmp/keylife-frame.png", frame);
    console.log("LOCAL BROWSER READY");
    await new Promise((resolve) => process.on("SIGTERM", resolve));
  } else {
    const headers = { "idempotency-key": crypto.randomUUID() };
    const { id } = await (await request("/api/generate", 200, form(), a, headers)).json();
    const hold = await first(
      "SELECT frozen,reserved_cost_fen FROM users JOIN wan_jobs ON users.id=user_id WHERE wan_jobs.id=?",
      id,
    );
    assert.deepEqual(hold, { frozen: 75, reserved_cost_fen: 360 });
    await waitFor(id, "polling");
    await (await mf.getQueueProducer("WAN_QUEUE")).send(id);
    await waitFor(id, "completed");
    assert.deepEqual([posts, polls, copies, frames], [1, 1, 1, 1]);
    const item = (await (await request("/api/history", 200, null, a)).json()).items[0];
    assert.equal(item.id, id);
    assert.ok(item.expiresAt);
    const file = await request(item.videoUrl, 200, null, a);
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(movie));
    await request(item.videoUrl, 404, null, b);
    await request("/api/status/" + id, 404, null, b);
    assert.equal((await (await request("/api/history", 200, null, b)).json()).items.length, 0);
    assert.equal(
      (await first("SELECT credits FROM credit_check WHERE frozen=0 AND credits=225")).credits,
      225,
    );
    console.log(
      "HTTP -> D1 hold 75/360 -> Queues -> first_frame -> poll -> private R2 -> settlement 225/0, owner 200 other 404",
    );
    const cost = {
      action: "wan-cost",
      jobId: id,
      reason: "local verification",
      actualCostFen: 400,
      requestId: crypto.randomUUID(),
    };
    await adminPost(cost);
    await adminPost(cost);
    assert.equal((await first("SELECT delta_fen FROM wan_cost_check WHERE id=?", id)).delta_fen, 40);
    const job = await (
      await request("/api/generate", 200, form(), a, { "idempotency-key": crypto.randomUUID() })
    ).json();
    await waitFor(job.id, "polling");
    await mf.dispose();
    mf = new Miniflare(options());
    origin = (await mf.ready).origin;
    await (await db()).prepare("UPDATE wan_jobs SET next_poll=0 WHERE id=?").bind(job.id).run();
    const trigger = async (offset = 0) => {
      const service = await mf.getWorker();
      await service.scheduled({ cron: "* * * * *", scheduledTime: Date.now() + offset });
    };
    await trigger();
    await waitFor(job.id, "completed");
    await (await mf.getQueueProducer("WAN_QUEUE")).send(job.id);
    await (await db())
      .prepare("UPDATE wan_jobs SET terminal_at=1,video_expires_at=2 WHERE id=?")
      .bind(id)
      .run();
    await request(item.videoUrl, 410, null, a);
    await trigger();
    await trigger();
    assert.equal(await (await mf.getR2Bucket("VIDEOS")).head(id + ".mp4"), null);
    assert.equal((await first("SELECT count(*) n FROM credit_ledger WHERE kind='settle'")).n, 2);
    assert.equal(posts, 2);
    console.log(
      "worker restart + scheduled recovery, repeated Cron expiry, download 410, 2 POSTs / 2 settlements",
    );
    await mf.dispose();
    defer = true;
    mf = new Miniflare(options());
    origin = (await mf.ready).origin;
    const third = await (
      await request("/api/generate", 200, form(), a, { "idempotency-key": crypto.randomUUID() })
    ).json();
    await waitFor(third.id, "queued");
    await mf.dispose();
    defer = false;
    mf = new Miniflare(options());
    origin = (await mf.ready).origin;
    await trigger(61000);
    await waitFor(third.id, "polling");
    await (await db()).prepare("UPDATE wan_jobs SET next_poll=0 WHERE id=?").bind(third.id).run();
    await trigger();
    await waitFor(third.id, "completed");
    assert.equal(posts, 3);
    console.log(
      "interrupted initial queue batch -> scheduled recovered queued order, 3 total submissions; duplicate cost confirmation delta 40",
    );
  }
} finally {
  await mf.dispose();
}
