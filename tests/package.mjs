import { checkVideoRange } from "./video-range.mjs";
// Real OpenNext server, middleware, app routes and assets. Only provider egress is simulated.
import { Miniflare, convertV4MiniflareOptions, Response } from "miniflare";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { parseConfigFileTextToJson } from "typescript";
import sharp from "sharp";
const local = JSON.parse(readFileSync("wrangler.local.json"));
const { config: runtime, error } = parseConfigFileTextToJson("wrangler.jsonc", readFileSync("wrangler.jsonc", "utf8"));
assert.ok(!error, "invalid wrangler.jsonc");
assert.equal(runtime.main, "worker.js");
assert.equal(local.compatibility_date, runtime.compatibility_date);
assert.deepEqual(local.compatibility_flags, runtime.compatibility_flags);
assert.equal(local.d1_databases[0].database_name, "local-only");
assert.equal(local.d1_databases[0].database_id, "00000000-0000-4000-8000-000000000009");
assert.equal(local.queues.producers[0].binding, "WAN_QUEUE");
assert.equal(local.r2_buckets[0].binding, "VIDEOS");
const defaultEntry = process.argv.includes("--default");
// Keep the 0007 fallback separate from the deployed queue/cron entrypoint.
// Both test profiles use only local resources, never production vars or bindings.
const { name, compatibility_date: date, compatibility_flags, d1_databases } = local;
const cfg = defaultEntry
  ? { name, compatibility_date: date, compatibility_flags, d1_databases, main: ".open-next/worker.js" }
  : { ...local, main: runtime.main };
const entry = cfg.main;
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
  entryPoints: [entry],
  write: false,
  metafile: true,
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["cloudflare:*"],
  banner: { js: 'import {createRequire} from "node:module";const require=createRequire("/worker.js");' },
  define: defaultEntry ? {} : { __KEYLIFE_OFFLINE_PACKAGE__: "true" },
});
for (const name of [
  ".open-next/worker.js",
  ".open-next/server-functions/default/handler.mjs",
  ".open-next/middleware/handler.mjs",
  entry,
])
  assert.ok(bundle.metafile.inputs[name], name);
console.log(
  "OpenNext full bundle",
  date,
  bundle.outputFiles[0].contents.length,
  defaultEntry ? "bytes: default OpenNext fetch" : "bytes: fetch + queue + scheduled",
);
if (defaultEntry) {
  assert.ok(!bundle.metafile.inputs["worker.js"]);
  assert.equal(cfg.main, ".open-next/worker.js");
  assert.ok(!cfg.queues && !cfg.r2_buckets && !cfg.triggers);
}
const root = mkdtempSync(join(tmpdir(), "keylife-package-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const configPath = join(root, "wrangler.json");
writeFileSync(configPath, JSON.stringify({ ...cfg, main: resolve(entry) }));
mkdirSync(join(root, "migrations"));
for (const file of readdirSync("migrations").filter((n) => n.endsWith(".sql"))) {
  if (!defaultEntry || /^(000[1-7]|0038)_/.test(file))
    copyFileSync(join("migrations", file), join(root, "migrations", file));
}
execFileSync(
  "node_modules/.bin/wrangler",
  ["d1", "migrations", "apply", "DB", "--local", "--config", configPath, "--persist-to", root],
  { env: { HOME: root, PATH: process.env.PATH, CI: "true", WRANGLER_SEND_METRICS: "false" } },
);
let defer = false,
  posts = 0,
  polls = 0,
  chatCalls = 0,
  copies = 0,
  frames = 0;
const options = () => ({
  ...convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: browser ? 8976 : 0,
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: date,
    compatibilityFlags: cfg.compatibility_flags,
    assets: {
      directory: resolve(".open-next/assets"),
      binding: "ASSETS",
      routerConfig: { has_user_worker: true },
    },
    bindings: {
      RESEND_API_KEY: "fixture",
      ADMIN_SECRET: admin,
      ADMIN_USERS_MODE:defaultEntry?"off":"write",
      PAID_ACCESS: "internal",
      PAID_INTERNAL_EMAILS: "localone@example.invalid",
      XPIVOT_ENABLED: "false",
      XPIVOT_ADMISSION: "closed",
      WAN_ADMISSION: defaultEntry ? "closed" : "open",
      ...(!defaultEntry && {
        APP_ORIGIN: "https://preview.example.invalid",
        EVA_IMAGE_ENABLED:"true", EVA_IMAGE_ADMISSION:"open", EVA_IMAGE_API_KEY:"mock",
        EVA_IMAGE_BUDGET_FEN:"100", EVA_IMAGE_MAX_REQUESTS:"10",
        EVA_LLM_ENABLED:"true", EVA_LLM_ADMISSION:"open", EVA_LLM_API_KEY:"mock",
        EVA_LLM_BUDGET_FEN:"100", EVA_LLM_MAX_REQUESTS:"10",
        DASHSCOPE_REGION: "cn-hongkong",
        DASHSCOPE_API_KEY: "mock",
        DASHSCOPE_WORKSPACE_ID: "ws-test",
      }),
    },
    d1Databases: { DB: cfg.d1_databases[0].database_id },
    ...(defaultEntry
      ? {}
      : {
          r2Buckets: ["VIDEOS"],
          queueProducers: { WAN_QUEUE: "local-only" },
          queueConsumers: {
            "local-only": { maxBatchSize: defer ? 50 : 1, maxBatchTimeout: defer ? 60 : 1 },
          },
        }),
    outboundService: async (req) => {

      if (req.url === "https://api.resend.com/emails") {
        const { to, text } = await req.json();
        inbox.set(to[0], text.match(/\d{6}/)[0]);
        return Response.json({id:"fixture"});
      }
      if (defaultEntry) throw Error("unexpected egress");
      const url = new URL(req.url);
      if (url.href === "https://api.eveapis.com/v1/images/generations")
        return Response.json({data:[{b64_json:frame.toString("base64")}]});
      if (url.href === "https://llm.eveapis.com/v1/chat/completions") {
        chatCalls++;
        return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"usage":{"prompt_tokens":10,"completion_tokens":10}}\n\ndata: [DONE]\n\n',
          {headers:{"content-type":"text/event-stream"}});
      }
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
        assert.equal(media.origin, "https://preview.example.invalid");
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
  if (path.startsWith("/api/")) {
    const directives = (r.headers.get("cache-control") ?? "")
      .toLowerCase()
      .split(",")
      .map((x) => x.trim());
    assert.ok(
      directives.includes("private") &&
        directives.includes("no-store") &&
        !directives.includes("public"),
      path,
    );
    assert.equal(r.headers.get("cdn-cache-control"), "no-store", path);
    assert.equal(r.headers.get("cloudflare-cdn-cache-control"), "no-store", path);
  }
  return r;
}
const inbox = new Map();
async function account(name, check = false) {
  const email = name + "@example.invalid",
    login = { email, password };
  await request("/api/auth/register", 202, login);
  await request("/api/auth/login", 401, login);
  await request("/api/auth/resend-verification", 429, {email});
  if (check) {
    await first("UPDATE registration_codes SET reserved_at=0 WHERE email=? RETURNING email", email);
    inbox.delete(email);
    await request("/api/auth/resend-verification", 202, {email});
    assert.equal((await first("SELECT count(*) n FROM mail_jobs WHERE to_email=? AND status='sent'",email)).n, 2);
  }
  const code = inbox.get(email);
  assert.match(code, /^\d{6}$/);
  assert.equal((await first("SELECT body_text FROM mail_jobs WHERE to_email=?", email)).body_text, "");
  const verified = await request("/api/auth/verify-email", 200, {...login, code});
  assert.equal(verified.headers.get("set-cookie"), null);
  await request("/api/auth/verify-email", 400, {...login, code});
  const signIn = async () => {
    const res = await request("/api/auth/login", 200, login);
    const value = res.headers.get("set-cookie");
    assert.ok(value?.includes("HttpOnly") && value.includes("Secure"));
    return value.split(";")[0];
  };
  if (check) {
    await first("UPDATE users SET email_verified_at=NULL WHERE email=? RETURNING id", email);
    const session = await signIn();
    await checkMode(session, false);
    await request("/api/credits", 403, { code: "bad" }, session);
    const unverified = await request("/api/generate", 403, form(), session);
    assert.equal((await unverified.json()).code, "email_unverified");
    await first("UPDATE users SET email_verified_at=datetime('now') WHERE email=? RETURNING id", email);
  }

  return signIn();
}
async function checkMode(cookie, enabled) {
  const mode = await (await request("/api/mode", 200, null, cookie)).json();
  assert.equal(mode.database, true);
  assert.equal(mode.mode, enabled ? "multi" : "mock");
  assert.equal(mode.providers, undefined); // public API strips provider identity
  for (const id of ["happywan480", "happywan-720"]) assert.equal(mode.videoModels.find(x=>x.id===id).enabled, enabled);
  assert.equal(mode.videoModels.find(x=>x.id==="v-seedance-mini-480").enabled,false);
  assert.equal(mode.videoModels.find((x) => x.id === "happywan480").credits5s, 75);
  assert.equal(mode.videoModels.find((x) => x.id === "happywan-720").credits5s, 150);
}
function form() {
  const body = new FormData();
  body.set("image", new File([frame], "test.png", { type: "image/png" }));
  for (const [k, v] of Object.entries({
    model: "happywan480",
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
  const schemaBefore = await first("SELECT count(*) n FROM sqlite_master");
  const home = await (await request("/")).text();
  const js = home.match(/src="(\/_next\/static\/[^"]+\.js)"/)?.[1];
  assert.ok(js);
  await request(js);
  const oldAssistant = await request("/assistant?prompt=secret", 308);
  assert.equal(oldAssistant.headers.get("location"), "/");
  assert.equal((await request("/assistant/", 308)).headers.get("location"), "/");
  await request("/api/assistant/chat", 410, { messages: [] });
  await request("/api/assistant/chat", 410);
  assert.ok(!home.includes("/assistant"), "nav must not link assistant");
  await request("/admin");
  // E-5.3 P1-03: skipTrailingSlashRedirect must not break legitimate
  // pages or account/API routes; HEAD /assistant also 308s home.
  const headAssistant = await fetch(origin + "/assistant", { method: "HEAD", redirect: "manual" });
  assert.equal(headAssistant.status, 308);
  assert.equal(headAssistant.headers.get("location"), "/");
  for (const path of ["/admin/", "/image", "/image/", "/canvas", "/canvas/"])
    await request(path);
  for (const path of ["/api/mode/", "/api/auth/me/", "/api/status/nonexistent/"]) {
    const r = await fetch(origin + path, { redirect: "manual" });
    assert.ok(r.status < 500, path + " -> " + r.status);
  }
  await checkMode("", false);
  const guest = await request("/api/generate", 401, form());
  assert.equal((await guest.json()).code, "login_required");
  const a = await account("localone", true),
    b = await account("localtwo");
  await checkMode(a, !defaultEntry);
  await checkMode(b, false);
  const denied = await request("/api/generate", 403, form(), b, { "idempotency-key": crypto.randomUUID() });
  assert.equal((await denied.json()).code, "INTERNAL_ONLY");
  assert.equal(posts, 0);
  console.log("Guest, unverified, verified ordinary and allowlisted roles OK");
  await request("/api/admin", 401);
  await request("/api/admin", 401, null, a);
  await request("/api/admin", 401, issue, a, adminHeaders);
  await adminPost({ action: "login" }, 401, { ...adminHeaders, "x-admin-secret": crypto.randomUUID() });
  const loginAdmin = async () => {
    const res = await adminPost({ action: "login" }, 200, { ...adminHeaders, "x-admin-secret": admin });
    const header = res.headers.get("set-cookie");
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"])
      assert.ok(header?.includes(flag));
    adminCookie = header.split(";")[0];
    const page = await request("/api/admin", 200, null, adminCookie);
    assert.ok((await page.json()).overview);
  };
  await loginAdmin();
  await adminPost({ action: "logout" });
  await request("/api/admin", 401, null, adminCookie);
  await adminPost(issue, 401);
  await loginAdmin();
  console.log("admin first visit, wrong secret, user isolation, login, logout and replay rejection OK");
  await adminPost(issue, 403, { ...adminHeaders, origin: "https://foreign.invalid" });
  await adminPost(issue, 403, {});
  if (defaultEntry) {
    await request("/api/auth/me", 200, null, a);
    await adminPost(issue, 503);
    await request("/api/credits", 503, { code: "test" }, a);
    await request("/api/generate", 503, form(), a);
    await request("/api/frame/unavailable", 404);
    await request("/api/status/hw-unknown", 503, null, a);
    const demo = form();
    demo.set("mode", "demo");
    const task = await (await request("/api/generate", 200, demo, a)).json();
    assert.equal(task.mode, "mock");
    await request("/api/status/" + task.id, 200, null, a);
    const items = (await (await request("/api/history", 200, null, a)).json()).items;
    assert.ok(items.some((item) => item.id === task.id));
    assert.equal(
      await first(
        "SELECT name FROM sqlite_master WHERE name IN ('wan_jobs','credit_ledger','redemption_codes')",
      ),
      null,
    );
    for (let i = 0; i < 6; i++)
      await adminPost({ action: "login" }, i < 5 ? 401 : 429, {
        ...adminHeaders,
        "x-admin-secret": crypto.randomUUID(),
      });
    assert.deepEqual(await first("SELECT count(*) n FROM sqlite_master"), schemaBefore);
    assert.equal(posts, 0);
    console.log(
      "Default OpenNext + 0007 + 0038, no R2/Queues: private headers, demo, history, admin, credits/real 503, no paid schema OK",
    );
  } else await paidFlow(a, b);
} finally {
  await mf.dispose();
}

async function paidFlow(a, b) {
  const code = (await (await adminPost(issue)).json()).code;
  assert.ok(code);
  await request("/api/credits", 200, { code }, a);
  console.log("real cookies, email gate, verification, admin CSRF, issue and redemption OK");
  const list=(await (await request("/api/admin/users/search",200,{q:"localone@example.invalid"},adminCookie,adminHeaders)).json()).data
  assert.equal(list.items.length,1)
  assert.equal(list.items[0].email,undefined)
  const uid=list.items[0].id
  for(const delta of ["0.1","-0.1"]){
    const detail=(await (await request("/api/admin/users/"+uid,200,null,adminCookie)).json()).data
    const body={action:"credits-adjust",userId:uid,delta,requestId:crypto.randomUUID(),confirmed:true,revision:detail.revision,expectedAvailableT:detail.availableT,expectedFrozenT:detail.frozenT,reason:"本地核验"}
    assert.equal((await (await adminPost(body)).json()).data.replayed,false)
    assert.equal((await (await adminPost(body)).json()).data.replayed,true)
  }
  console.log("Worker admin search, snapshot, paired decimal adjustments and replay OK")
  if (browser) {
    writeFileSync("/tmp/keylife-frame.png", frame);
    console.log("LOCAL BROWSER READY");
    await new Promise((resolve) => process.on("SIGTERM", resolve));
  } else {
    const headers = { "idempotency-key": crypto.randomUUID() };
    const switched = form();
    switched.set("expectedUserId", "different-account");
    await request("/api/generate", 409, switched, a, headers);
    const stale = form();
    stale.set("expectedCredits", "30");
    await request("/api/generate", 409, stale, a, headers);
    assert.equal((await first("SELECT count(*) n FROM wan_jobs")).n, 0);
    assert.equal((await first("SELECT count(*) n FROM credit_ledger WHERE kind='hold'")).n, 0);
    assert.equal(posts, 0);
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
    await checkVideoRange(request, item.videoUrl, movie, a, b);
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
    const image = {model:"eva-img-gemini-2.5-flash-image", prompt:"sunrise", aspect_ratio:"9:16"};
    const imageKey = {"idempotency-key":crypto.randomUUID()};
    const task = await (await request("/api/eva-image/generate",202,image,a,imageKey)).json();
    for (let i=0; i<80; i++) {
      if ((await first("SELECT status FROM image_tasks WHERE id=?",task.id)).status==="succeeded") break;
      await sleep(250);
    }
    const replay = await (await request("/api/eva-image/generate",200,image,a,imageKey)).json();
    assert.equal(replay.id,task.id);
    assert.ok(Buffer.from(await (await request(replay.images[0],200,null,a)).arrayBuffer()).equals(frame));
    const chatPath = "/api/eva-assistant/chat";
    const chatKey = {"idempotency-key":crypto.randomUUID()};
    const prompt = {model:"eva-llm-kimi-k3-1-pro-261024", message:"hello"};
    const lookup = {model:prompt.model, lookupMessage:prompt.message, checkOnly:true, stream:false};
    await request(chatPath,401,lookup,"",chatKey);
    await request(chatPath,403,lookup,b,chatKey);
    await request(chatPath,401,{...lookup,owner:"other-user"},a,chatKey);
    await request(chatPath,400,{...lookup,checkOnly:false},a,chatKey);
    await request(chatPath,409,lookup,a,chatKey);
    assert.equal(chatCalls,0);
    const chat = await request(chatPath,200,{...prompt,stream:true},a,chatKey);
    assert.equal(chat.headers.get("content-type"),"text/event-stream; charset=utf-8");
    assert.equal(chat.headers.get("cache-control"),"private, no-store, no-transform");
    assert.equal(chat.headers.get("x-accel-buffering"),"no");
    assert.match(await chat.text(),/"done":true,"credits":0.1/);
    await request(chatPath,409,{...lookup,lookupMessage:"changed"},a,chatKey);
    const recovered = await (await request(chatPath,200,lookup,a,chatKey)).json();
    assert.equal(recovered.text,"ok");
    assert.equal(recovered.credits,0.1);
    assert.equal(chatCalls,1);
    assert.equal((await first(`SELECT count(*) n FROM credit_ledger l JOIN eva_calls c ON c.id=l.ref
      WHERE c.business='llm' AND c.idempotency_key=? AND l.kind='settle'`,chatKey["idempotency-key"])).n,1);
    assert.deepEqual(await first("SELECT credits,frozen FROM users WHERE email='localone@example.invalid'"),
      {credits:74.3,frozen:0});
    console.log("Local EVA image queue, delivery/replay and streamed token settlement OK");
    const email = "localone@example.invalid";
    async function status(action) {
      const detail=(await (await request("/api/admin/users/"+uid,200,null,adminCookie)).json()).data
      await adminPost({action,userId:uid,reason:"本地复核",requestId:crypto.randomUUID(),revision:detail.revision,confirmed:true})
    }
    const a2=(await request("/api/auth/login",200,{email,password})).headers.get("set-cookie").split(";")[0]
    await status("user-disable")
    await request("/api/credits",401,{code:"invalid"},a2)
    await request("/api/credits",401,{code:"invalid"},a)
    await request("/api/buy/orders/test/redeem",401,{},a)
    await request("/api/image/generate",401,{prompt:"demo"},a)
    await request("/api/eva-audio/generate",401,{prompt:"demo"},a)
    await request(chatPath,401,prompt,a,chatKey)
    const demo=form();demo.set("mode","demo");await request("/api/generate",401,demo,a)
    assert.equal((await first("select count(*) n from sessions where user_id=?",uid)).n,0)
    await request("/api/credits",400,{code:"invalid"},b)
    await request("/api/auth/login",401,{ email, password });
    await request("/api/eva-image/generate",401,image,a,imageKey);
    await request("/api/generate",401,form(),a,headers);
    await status("user-enable")
    await request("/api/credits",401,{code:"invalid"},a)
    await request("/api/credits",401,{code:"invalid"},a2)
    await request("/api/auth/login",200,{email,password})
    assert.equal(posts,3);assert.equal(chatCalls,1)
    console.log("Disabled account cannot log in or replay a paid generation with a previous cookie");
    console.log(
      "interrupted initial queue batch -> scheduled recovered queued order, 3 total submissions; duplicate cost confirmation delta 40",
    );
  }
}
