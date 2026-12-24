import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(name, ctx, next) {
    return next(["./bailian", "./paid", "./paid-env"].includes(name) ? name + ".ts" : name, ctx);
  },
});
const { isBailianConfigured, submitBailianWan } = await import("../src/lib/bailian.ts");
const { processJob, order, redeem, digest } = await import("../src/lib/paid.ts");
const key = "1234567890123456";
const input = {
  imageBase64: "AA==",
  imageMime: "image/png",
  prompt: "test",
  duration: 5,
  resolution: "480P",
};

function setup(t) {
  process.env.APP_ORIGIN = "https://preview.example.invalid";
  process.env.NODE_ENV = "test";
  process.env.DASHSCOPE_API_KEY = "mock";
  process.env.DASHSCOPE_WORKSPACE_ID = "ws-test";
  delete process.env.DASHSCOPE_REGION;
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of [
    "0001_init",
    "0002_auth",
    "0007_auth_security",
    "0008_credits",
    "0009_paid_safety",
    "0010_delivery",
  ])
    db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  db.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a','','','','yes',0),('b','b','','','','yes',0),('c','c','','','','yes',0); INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','initial','grant',500,'seed')`);
  const files = new Map(),
    queue = [],
    calls = [];
  const env = {
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql);
        return {
          run: async () => stmt.run(),
          bind: (...args) => ({
            all: async () => ({ results: stmt.all(...args) }),
            first: async () => stmt.get(...args),
            run: async () => stmt.run(...args),
          }),
        };
      },
    },
    VIDEOS: {
      put: async (k, v) => files.set(k, await new Response(v).text()),
      get: async (k) => (files.has(k) ? new Response(files.get(k)) : null),
      delete: async (k) => files.delete(k),
    },
    WAN_QUEUE: { send: async (...args) => queue.push(args) },
  };
  const mock = { state: "SUCCEEDED" };
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push([String(url), opts]);
    if (opts.method === "POST") return Response.json({ output: { task_id: "remote" } });
    if (String(url).includes("/tasks/"))
      return Response.json({
        output: {
          task_status: mock.state,
          video_url: "https://video.invalid/movie",
        },
      });
    return new Response("0000ftypisom", {
      headers: { "Content-Type": "video/mp4", "content-length": "12" },
    });
  });
  const balances = () =>
    Object.values(db.prepare("SELECT credits,frozen FROM users WHERE id='a'").get());
  const due = () => db.exec("UPDATE wan_jobs SET next_poll=0 WHERE state IN ('polling','copying')");
  return { env, db, balances, files, calls, queue, mock, due };
}
test("one redemption, replay and immutable ledger", async (t) => {
  const { env, db, balances } = setup(t);
  db.prepare("INSERT INTO redemption_codes(id,code_hash,credits,created_at) VALUES('v',?,75,'')").run(
    await digest("voucher"),
  );
  await Promise.all(Array.from({ length: 50 }, () => redeem(env.DB, "a", "voucher")));
  assert.ok(!(await redeem(env.DB, "b", "voucher")));
  assert.deepEqual(balances(), [575, 0]);
  assert.throws(() => db.exec("DELETE FROM credit_ledger"), /immutable/);
  assert.throws(() => db.exec("UPDATE credit_ledger SET amount=1"), /immutable/);
});
test("ledger failure rolls back code and balance", async (t) => {
  const { env, db, balances } = setup(t);
  db.prepare("INSERT INTO redemption_codes(id,code_hash,credits,created_at) VALUES('v',?,75,'')").run(
    await digest("voucher"),
  );
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON credit_ledger BEGIN SELECT RAISE(ABORT,'fail'); END");
  await assert.rejects(redeem(env.DB, "a", "voucher"));
  assert.equal(db.prepare("SELECT used_by FROM redemption_codes").get().used_by, null);
  assert.deepEqual(balances(), [500, 0]);
});
test("missing workspace/key disables provider", (t) => {
  setup(t);
  delete process.env.DASHSCOPE_WORKSPACE_ID;
  assert.equal(isBailianConfigured(), false);
  process.env.DASHSCOPE_WORKSPACE_ID = "ws-test";
  delete process.env.DASHSCOPE_API_KEY;
  assert.equal(isBailianConfigured(), false);
});
for (const patch of [{ duration: -1 }, { duration: 45 }, { duration: 10 }, { resolution: "1080P" }])
  test("reject " + JSON.stringify(patch), async (t) => {
    const { env, calls } = setup(t);
    await assert.rejects(order(env, "a", key, { ...input, ...patch }));
    await assert.rejects(submitBailianWan({ ...input, ...patch }));
    assert.equal(calls.length, 0);
  });
test("unverified and insufficient balance", async (t) => {
  const { env, db } = setup(t);
  db.exec("UPDATE users SET email_verified_at=NULL WHERE id='a'");
  for (const user of ["a", "b"]) await assert.rejects(order(env, user, key, input), /balance/);
  assert.equal(db.prepare("SELECT count(*) n FROM wan_jobs").get().n, 0);
});
test("concurrency after refund, server price", async (t) => {
  const { env, balances, mock, due } = setup(t);
  const high = { ...input, resolution: "720P", credits: 1, cost_fen: 1 };
  const { id } = await order(env, "a", key, high);
  await processJob(env, id);
  mock.state = "FAILED";
  due();
  await processJob(env, id);
  await order(env, "a", key + "2", high);
  await assert.rejects(order(env, "a", key + "3", high), /concurrency/);
  assert.deepEqual(balances(), [350, 150]);
});
test("duplicate submit, poll, R2 delivery and snapshot settlement", async (t) => {
  const { env, db, calls, balances, files, queue, mock, due } = setup(t);
  const [a, b] = await Promise.all(Array.from({ length: 20 }, () => order(env, "a", key, input)));
  assert.equal(a.id, b.id);
  await assert.rejects(order(env, "a", key, { ...input, prompt: "different" }), /conflict/);
  assert.deepEqual(balances(), [425, 75]);
  db.exec("UPDATE model_prices SET credits=999");
  const run = () => processJob(env, a.id);
  await Promise.all([run(), run()]);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0][0]).host, "ws-test.cn-hongkong.maas.aliyuncs.com");
  assert.deepEqual(JSON.parse(calls[0][1].body).parameters, {
    ratio: "adaptive",
    duration: 5,
    resolution: "480P",
  });
  assert.deepEqual(queue, [[a.id], [a.id, { delaySeconds: 15 }]]);
  mock.state = "RUNNING";
  due();
  await run();
  assert.deepEqual(balances(), [425, 75]);
  mock.state = "SUCCEEDED";
  due();
  await Promise.all([run(), run()]);
  await run();
  assert.equal(files.get(a.id + ".mp4"), "0000ftypisom");
  assert.deepEqual(balances(), [425, 0]);
  assert.deepEqual(
    db
      .prepare("SELECT kind FROM credit_ledger ORDER BY id")
      .all()
      .map((x) => x.kind),
    ["grant", "hold", "settle"],
  );
  assert.equal(calls.length, 4);
});
for (const reason of ["FAILED", "queue failure"])
  test(reason + " refunds once", async (t) => {
    const { env, db, balances, mock, due } = setup(t);
    if (reason === "queue failure")
      env.WAN_QUEUE.send = async () => {
        throw Error();
      };
    const result = await order(env, "a", key, input).catch(() => null);

    if (result) {
      await processJob(env, result.id);

      mock.state = "FAILED";
      due();
      await processJob(env, result.id);
      await processJob(env, result.id);
    }
    assert.deepEqual(balances(), [500, 0]);
    assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind='refund'").get().n, 1);
  });

// Exercise actual route handlers with in-memory bindings and a stub session.
const stubs = {
  "next/server": "export const NextRequest=Request, NextResponse=Response",
  "@opennextjs/cloudflare": "export const getCloudflareContext=()=>({env:globalThis.fixture})",
  "@/lib/auth": `export const getCurrentUser=async req=>req.headers.has("guest")?null:({id:req.headers.get("user")||"a",verified:!req.headers.has("unverified")});
    export const requireVerified=u=>!u?{status:401,error:"login"}:u.verified?null:{status:403,error:"verify"}`,
  "@/lib/mail":
    "export const enqueueMail=async(e,p,s,b)=>{globalThis.mail=b},siteUrl=()=>'https://local.invalid',mailSendStats=async()=>({lastHour:0,lastDay:0}),listMailJobs=()=>[], mailQueueStats=()=>null, retryPendingMail=()=>null",
  "@/lib/db": `export const getDb=async()=>globalThis.fixture.DB,getDatabaseKind=()=>"d1",listUserTasks=async()=>[],listModerationLogs=()=>[], saveTaskToDb=async()=>{},saveModerationLog=async()=>{},
    getTaskFromDb=async()=>null,updateTaskInDb=async()=>{},hasDatabase=async()=>true`,
  "@/lib/mj": "export const isMjConfigured=()=>false",
  "@/lib/deepseek": "export const isDeepSeekConfigured=()=>false",
};
registerHooks({
  resolve(name, ctx, next) {
    if (stubs[name])
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stubs[name]) };
    if (name.startsWith("@/"))
      return next(new URL("../src/" + name.slice(2) + ".ts", import.meta.url).href, ctx);
    return next(name, ctx);
  },
});
const { POST } = await import("../src/app/api/generate/route.ts");
const { GET } = await import("../src/app/api/status/[id]/route.ts");
const mode = await import("../src/app/api/mode/route.ts");
const credits = await import("../src/app/api/credits/route.ts");
const { default: sharp } = await import("sharp");
const frame = await sharp({ create: { width: 320, height: 256, channels: 3, background: "white" } })
  .png()
  .toBuffer();
function generate(fields = {}, headers = {}) {
  const form = new FormData();
  form.set("image", new File([frame], "frame.png", { type: "image/png" }));
  for (const [k, v] of Object.entries({
    model: "happywan480",
    prompt: "sunrise",
    expectedCredits: "75",
    ...fields,
  }))
    form.set(k, v);
  return POST(
    new Request("https://localhost/api/generate", {
      method: "POST",
      body: form,
      headers: { "Idempotency-Key": key, ...headers },
    }),
  );
}
test("unconfigured route returns demo and reports disconnected", async (t) => {
  const { env, calls } = setup(t);
  globalThis.fixture = env;
  delete process.env.DASHSCOPE_WORKSPACE_ID;
  assert.equal((await (await mode.GET()).json()).providers.wan, false);
  assert.equal((await generate()).status, 503);
  assert.equal((await (await generate({ mode: "demo" })).json()).mode, "mock");
  assert.equal(calls.length, 0);
});
test("route blocks overrides, stale price and unverified session", async (t) => {
  const { env, balances } = setup(t);
  globalThis.fixture = env;
  for (const fields of [{ duration: "-1" }, { duration: "45" }, { resolution: "1080P" }])
    assert.equal((await generate(fields)).status, 400);
  assert.equal((await generate({ expectedCredits: "1" })).status, 409);
  assert.equal((await generate({}, { unverified: "1" })).status, 403);
  assert.deepEqual(balances(), [500, 0]);
});
test("owner-only R2 download, no upstream URL", async (t) => {
  const { env, due } = setup(t);
  globalThis.fixture = env;
  const { id } = await (await generate()).json();
  const read = (user, query = "") =>
    GET(
      { headers: new Headers({ user }), nextUrl: new URL("https://localhost/" + query) },
      { params: Promise.resolve({ id }) },
    );
  assert.equal((await read("a", "?download")).status, 404);
  await processJob(env, id);
  due();
  await processJob(env, id);
  assert.equal((await (await read("a")).json()).videoUrl, "/api/status/" + id + "?download=1");
  assert.equal((await read("b", "?download")).status, 404);
  assert.equal(await (await read("a", "?download")).text(), "0000ftypisom");
});
test("redemption attempt throttle", async (t) => {
  const { env } = setup(t);
  globalThis.fixture = env;
  const request = () => credits.POST({ headers: new Headers(), json: async () => ({ code: "bad" }) });
  await request();
  env.DB.prepare("UPDATE redemption_limits SET attempts=10,minute=unixepoch()/60").bind().run();
  assert.equal((await request()).status, 429);
});
test("admin issuance, redemption and idempotent adjustment", async (t) => {
  const { adminAction } = await import("../src/lib/admin.ts");
  const { env, balances } = setup(t);
  globalThis.fixture = env;
  const { code } = await adminAction({
    action: "code-create",
    requestId: crypto.randomUUID(),
    reason: "test issue",
    credits: 75,
  });
  await redeem(env.DB, "a", code);
  const adjust = {
    action: "credits-adjust",
    reason: "reviewed",
    userId: "a",
    requestId: crypto.randomUUID(),
    delta: -100,
  };
  await adminAction(adjust);
  await adminAction(adjust);
  assert.deepEqual(balances(), [475, 0]);
});
test("R2 failure keeps hold until successful retry", async (t) => {
  const { env, balances, due, calls } = setup(t);
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  const put = env.VIDEOS.put;
  env.VIDEOS.put = async () => {
    throw Error("storage unavailable");
  };
  due();
  await assert.rejects(processJob(env, id), /storage/);
  assert.deepEqual(balances(), [425, 75]);
  env.VIDEOS.put = put;
  due();
  await processJob(env, id);
  assert.deepEqual(balances(), [425, 0]);
  assert.equal(calls.filter(([, opts]) => opts.method === "POST").length, 1);
});
test("worker crash after claiming submission never repeats POST", async (t) => {
  const { env, db, balances, calls } = setup(t);
  const { id } = await order(env, "a", key, input);
  db.exec("UPDATE wan_jobs SET state='sending'");
  await processJob(env, id);
  t.mock.method(Date, "now", () => 4102444800000);
  await processJob(env, id);
  assert.equal(calls.length, 0);
  assert.deepEqual(balances(), [425, 75]);
});
test("720P quote comes from D1, payload ignores client parameters", async (t) => {
  const { env, db, balances, calls } = setup(t);
  globalThis.fixture = env;
  db.exec("UPDATE model_prices SET credits=155 WHERE resolution='720P'");
  const catalog = await (await mode.GET()).json();
  assert.equal(catalog.videoModels.find((m) => m.id === "happywan-720").credits5s, 155);
  const { id } = await (
    await generate({
      model: "happywan-720",
      expectedCredits: "155",
      parameters: '{"duration":-1}',
      credits: 1,
    })
  ).json();
  await processJob(env, id);
  assert.deepEqual(JSON.parse(calls[0][1].body).parameters, {
    ratio: "adaptive",
    duration: 5,
    resolution: "720P",
  });
  assert.deepEqual(balances(), [345, 155]);
});
const { adminAction } = await import("../src/lib/admin.ts");
const row = (db) => db.prepare("SELECT * FROM wan_jobs ORDER BY rowid DESC LIMIT 1").get();
const reconcile = (db) =>
  assert.equal(
    db
      .prepare(
        "SELECT count(*) n FROM credit_check WHERE credits<>ledger_available OR frozen<>ledger_frozen",
      )
      .get().n,
    0,
  );
const action = (jobId, action) => ({
  action,
  jobId,
  requestId: crypto.randomUUID(),
  reason: "verified incident",
});
for (const [resolution, credits, model, reserved] of [
  ["480P", 75, 300, 360],
  ["720P", 150, 600, 720],
]) {
  test(resolution + " independent cost snapshot", async (t) => {
    const { env, db } = setup(t);
    await order(env, "a", key, { ...input, resolution });
    db.exec("UPDATE model_prices SET credits=900,output_rate_fen=90");
    const x = row(db);
    assert.deepEqual(
      [
        x.credits,
        x.input_seconds,
        x.estimated_input_seconds,
        x.output_seconds,
        x.overhead_bps,
        x.estimated_model_cost_fen,
        x.estimated_cost_fen,
        x.reserved_cost_fen,
        x.actual_cost_fen,
        x.cost_status,
      ],
      [credits, 0, 5, 5, 2000, model, reserved, reserved, null, "unconfirmed"],
    );
    assert.throws(() => db.exec("UPDATE wan_jobs SET reserved_cost_fen=1"), /locked/);
    reconcile(db);
  });
}
test("300 remaining, 800 single cap and ledger abort", async (t) => {
  const { env, db, balances } = setup(t);
  db.exec("UPDATE model_prices SET output_rate_fen=200");
  await assert.rejects(order(env, "a", key, input), /budget/);
  db.exec(
    "UPDATE model_prices SET output_rate_fen=30; CREATE TRIGGER abort_ledger BEFORE INSERT ON credit_ledger BEGIN SELECT RAISE(ABORT,'ledger'); END",
  );
  await assert.rejects(order(env, "a", key, input), /ledger/);
  assert.deepEqual(balances(), [500, 0]);
  assert.equal(row(db), undefined);
  db.exec("DROP TRIGGER abort_ledger");
  globalThis.fixture = env;
  for (let i = 0; i < 7; i++) {
    const { id } = await order(env, "a", key + i, input);
    db.exec("UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE state='queued'");
    if (!i) assert.ok((await adminAction({ ...action(id, "wan-cost"), actualCostFen: 540 })).ok);
  }
  assert.equal(
    db
      .prepare(
        "SELECT sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))) s FROM wan_jobs",
      )
      .get().s,
    2700,
  );
  await assert.rejects(order(env, "a", key + "8", input), /budget/);
  reconcile(db);
});
test("10 concurrent 30 credit holds on 100, user 1 and global 2", async (t) => {
  const { env, db, balances } = setup(t);
  db.exec(`INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','adj','remove',400,'fixture'),('b','b','grant',100,'fixture'),('c','c','grant',100,'fixture');
    UPDATE model_prices SET credits=30`);
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) => order(env, "a", key + i, input)),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.deepEqual(balances(), [70, 30]);
  await order(env, "b", key, input);
  await assert.rejects(order(env, "c", key, input), /concurrency/);
  reconcile(db);
});
for (const reason of ["timeout", "lost", "malformed", "UNKNOWN", "missing url"]) {
  test(reason + " holds for review without second POST", async (t) => {
    const { env, db, balances, calls, mock, due } = setup(t);
    const { id } = await order(env, "a", key, input);
    if (reason === "lost")
      globalThis.fetch.mock.mockImplementation(async () => {
        calls.push(["lost", { method: "POST" }]);
        throw Error();
      });
    if (reason === "malformed")
      globalThis.fetch.mock.mockImplementation(async () => Response.json({ output: {} }));
    await processJob(env, id);
    if (reason === "timeout") t.mock.method(Date, "now", () => 4102444800000);
    if (reason === "missing url")
      globalThis.fetch.mock.mockImplementation(async () =>
        Response.json({ output: { task_status: "SUCCEEDED" } }),
      );
    mock.state = "UNKNOWN";
    due();
    await processJob(env, id);
    await processJob(env, id);
    assert.equal(row(db).state, "unknown");
    assert.deepEqual(balances(), [425, 75]);
    assert.ok(calls.filter(([, o]) => o.method === "POST").length <= 1);
    reconcile(db);
  });
}
test("manual refund, late success, billing and immutable audit", async (t) => {
  const { env, db, balances, due } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  due();
  env.VIDEOS.put = async () => {
    throw Error("copy");
  };
  await assert.rejects(processJob(env, id), /copy/);
  const cost = { ...action(id, "wan-cost"), actualCostFen: 150, actualOutputSeconds: 5 };
  assert.ok((await adminAction(cost)).ok);
  const refund = action(id, "wan-refund");
  assert.equal((await adminAction({ ...refund, reason: "" })).ok, false);
  assert.ok((await adminAction(refund)).ok);
  assert.ok((await adminAction(refund)).ok);
  await processJob(env, id);
  db.exec("UPDATE wan_jobs SET state='completed' WHERE state='copying'");
  assert.deepEqual(balances(), [500, 0]);
  assert.deepEqual(
    [row(db).state, row(db).actual_cost_fen, row(db).reserved_cost_fen],
    ["failed", 150, 360],
  );
  assert.throws(() => db.exec("UPDATE admin_audit SET reason='changed'"), /immutable/);
  assert.equal(db.prepare("SELECT count(*) n FROM admin_audit WHERE action='refund'").get().n, 1);
  reconcile(db);
});
test("three consecutive provider failures pause model", async (t) => {
  const { env, db, due } = setup(t);
  let seq = 0;
  globalThis.fetch.mock.mockImplementation(async (u, o) =>
    Response.json({
      output: o.method === "POST" ? { task_id: "remote" + ++seq } : { task_status: "FAILED" },
    }),
  );
  for (let i = 0; i < 3; i++) {
    const { id } = await order(env, "a", key + i, input);
    await processJob(env, id);
    due();
    await processJob(env, id);
  }
  await assert.rejects(order(env, "a", key + "4", input), /paused/);
  assert.equal(db.prepare("SELECT failures FROM wan_health").get().failures, 3);
});
test("auth gates, disabled before and after hold, demo never charges", async (t) => {
  const { env, balances, db, calls } = setup(t);
  globalThis.fixture = env;
  for (const [header, status] of [
    ["guest", 401],
    ["unverified", 403],
  ]) {
    assert.equal((await generate({}, { [header]: "1" })).status, status);
    assert.equal((await credits.POST({ headers: new Headers({ [header]: "1" }) })).status, status);
  }
  assert.equal((await (await generate({ mode: "demo" })).json()).mode, "mock");
  assert.equal(row(db), undefined);
  const { id } = await order(env, "a", key, input);
  db.exec("UPDATE users SET disabled=1 WHERE id='a'");
  assert.equal((await generate()).status, 403);
  await processJob(env, id);
  assert.equal(calls.length, 0);
  assert.deepEqual(balances(), [500, 0]);
});
test("missing bindings and region mismatch fail closed before reservation", async (t) => {
  const { env, db, balances } = setup(t);
  for (const [binding, code] of [
    ["VIDEOS", "STORAGE_NOT_CONFIGURED"],
    ["WAN_QUEUE", "QUEUE_NOT_CONFIGURED"],
    ["DB", "GENERATION_UNAVAILABLE"],
  ]) {
    globalThis.fixture = { ...env, [binding]: undefined };
    const response = await generate({ mode: "real" });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, code);
  }
  globalThis.fixture = env;
  process.env.DASHSCOPE_REGION = "cn-beijing";
  assert.equal((await generate()).status, 503);
  assert.equal(row(db), undefined);
  assert.deepEqual(balances(), [500, 0]);
});
test("first-frame capability, spec and queued response", async (t) => {
  const { env, calls, mock, due, db } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  const [url, opts] = calls[0],
    body = JSON.parse(opts.body);
  assert.ok(url.endsWith("/api/v1/services/aigc/video-generation/video-synthesis"));
  assert.equal(body.model, "happywan");
  assert.equal(body.input.media[0].type, "first_frame");
  assert.ok(!("img_url" in body.input));
  const { GET: frameGet } = await import("../src/app/api/frame/[id]/route.ts");
  const read = (url) => frameGet(new Request(url), { params: Promise.resolve({ id }) });
  assert.equal((await read(body.input.media[0].url)).status, 200);
  assert.equal((await read(body.input.media[0].url + "x")).status, 404);
  mock.state = "PENDING";
  due();
  await processJob(env, id);
  assert.equal(row(db).state, "polling");
  db.exec("UPDATE wan_jobs SET asset_expiry=0");
  assert.equal((await read(body.input.media[0].url)).status, 404);
});
test("file signatures, image bounds, URL prohibition and unsafe downloads", async (t) => {
  const { validFrame } = await import("../src/lib/frame.ts");
  const { downloadVideo } = await import("../src/lib/bailian.ts");
  const { env, calls } = setup(t);
  globalThis.fixture = env;
  for (const type of ["png", "jpeg", "webp"]) {
    const data = await sharp(frame).toFormat(type).toBuffer();
    assert.ok(await validFrame(new File([data], "x", { type: "image/" + type })));
    assert.equal(await validFrame(new File(["invalid"], "x", { type: "image/" + type })), false);
  }
  assert.equal(
    await validFrame(new File([await sharp(frame).resize(16).toBuffer()], "x", { type: "image/png" })),
    false,
  );
  assert.equal(
    await validFrame(new File([new Uint8Array(10485761)], "x", { type: "image/png" })),
    false,
  );
  assert.equal((await generate({ img_url: "https://example.invalid" })).status, 400);
  for (const url of [
    "blob:https://video.invalid/test",
    "http://video.invalid",
    "https://localhost",
    "https://127.0.0.1",
    "https://10.0.0.1",
    "https://[::1]",
    "https://video.invalid.evil.invalid",
    "https://evil.aliyuncs.com",
  ])
    await assert.rejects(downloadVideo(url), /host/);
  assert.equal(calls.length, 0);
  for (const response of [
    Response.redirect("https://127.0.0.1"),
    new Response("x", { headers: { "content-length": "987654321", "content-type": "video/mp4" } }),
    new Response("0000ftypisom", { headers: { "content-length": "12", "content-type": "text/html" } }),
  ]) {
    globalThis.fetch.mock.mockImplementation(async () => response);
    await assert.rejects(downloadVideo("https://video.invalid/out"));
  }
});
test("registered account starts at zero, login throttle, verification, reset and revocation", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  const auth = await import("../src/lib/auth.ts");
  const email = "account@example.invalid",
    password = "fixture-password";
  const token = () => globalThis.mail.match(/token=([a-f0-9]+)/)[1];
  assert.equal((await auth.registerUser(email, password)).status, 202);
  const before = await auth.loginUser(email, password, "ip");
  assert.equal(before.user.credits, 0);
  assert.equal(auth.requireVerified(before.user).status, 403);
  assert.ok((await auth.verifyEmailToken(token())).ok);
  assert.equal((await auth.verifyEmailToken(token())).status, 400);
  assert.equal((await auth.loginUser(email, password, "ip")).user.emailVerified, true);
  await auth.createSession(before.user.id);
  await auth.requestPasswordReset(email);
  assert.ok((await auth.resetPasswordWithToken(token(), password + "2")).ok);
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 0);
  assert.equal((await auth.resetPasswordWithToken(token(), password)).status, 400);
  assert.ok((await auth.loginUser(email, password + "2", "ip")).user);
  for (let i = 0; i < 5; i++) assert.equal((await auth.loginUser(email, password, "ip")).status, 401);
  assert.equal((await auth.loginUser(email, password, "ip")).status, 429);
});
test("five per account, fifteen per IP, and digest plus tail", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  const req = (user, ip = "fixture") =>
    credits.POST({
      headers: new Headers({ user, "cf-connecting-ip": ip }),
      json: async () => ({ code: "wrong" }),
    });
  // Freeze the SQL minute for deterministic boundary tests.
  db.function("unixepoch", () => 123456);
  db.exec(
    "INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at) VALUES('d','d','','','','yes')",
  );
  for (const user of ["a", "b", "c"]) {
    for (let i = 0; i < 5; i++) assert.equal((await req(user)).status, 400);
    assert.equal((await req(user)).status, 429);
  }
  assert.equal((await req("d")).status, 429);
  assert.equal((await req("d", "other")).status, 400);
  for (const credits of [75, 150, 300, 750]) {
    const { code } = await adminAction({
      action: "code-create",
      requestId: crypto.randomUUID(),
      reason: "test issue",
      credits,
    });
    const data = db.prepare("SELECT * FROM redemption_codes WHERE credits=?").get(credits);
    assert.equal(data.tail, code.slice(-4));
    assert.equal(data.code_hash, await digest(code));
    assert.ok(!JSON.stringify(data).includes(code));
  }
});
test("admin reason required, immutable journal and admin access control", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  const { checkAdmin } = await import("../src/lib/admin.ts");
  process.env.ADMIN_SECRET = "mock-admin";
  assert.equal(checkAdmin(new Request("https://local.invalid")), false);
  assert.equal(
    checkAdmin(new Request("https://local.invalid", { headers: { "x-admin-secret": "mock-admin" } })),
    true,
  );
  const change = { action: "credits-adjust", userId: "a", requestId: crypto.randomUUID(), delta: 30 };
  assert.equal((await adminAction(change)).ok, false);
  assert.deepEqual(balances(), [500, 0]);
  assert.ok((await adminAction({ ...change, reason: "correction" })).ok);
  assert.equal((await adminAction({ ...change, reason: "correction", delta: -30 })).ok, false);
  assert.deepEqual(balances(), [530, 0]);
  reconcile(db);
});
test("unknown can only recheck existing provider id, never POST again", async (t) => {
  const { env, db, due, mock, calls } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  mock.state = "UNKNOWN";
  due();
  await processJob(env, id);
  assert.ok((await adminAction(action(id, "wan-recheck"))).ok);
  mock.state = "SUCCEEDED";
  await processJob(env, id);
  assert.equal(row(db).state, "completed");
  assert.equal(calls.filter(([, opts]) => opts.method === "POST").length, 1);
  reconcile(db);
});
test("history and status require ownership, guest demo bound to browser", async (t) => {
  const { env, balances } = setup(t);
  globalThis.fixture = env;
  const history = await import("../src/app/api/history/route.ts");
  const { id } = await (await generate()).json();
  const request = (user) => ({ headers: new Headers({ user }), nextUrl: new URL("https://localhost/") });
  assert.equal((await GET(request("b"), { params: Promise.resolve({ id }) })).status, 404);
  assert.equal((await (await history.GET(request("b"))).json()).items.length, 0);
  assert.equal((await (await history.GET(request("a"))).json()).items[0].id, id);
  const demo = await generate({ mode: "demo" }, { guest: "1" });
  const cookie = demo.headers.get("set-cookie").match(/keylife-demo=([^;]+)/)[1];
  const ctx = { params: Promise.resolve(await demo.json()) };
  const read = (token) =>
    GET({ headers: new Headers({ guest: "1" }), cookies: { get: () => ({ value: token }) } }, ctx);
  assert.equal((await read("wrong")).status, 404);
  assert.equal((await read(cookie)).status, 200);
  assert.deepEqual(balances(), [425, 75]);
});
test("no credential or production enablement, no charges or fallback", async (t) => {
  const { env, db, balances, calls } = setup(t);
  globalThis.fixture = env;
  delete process.env.DASHSCOPE_API_KEY;
  const missing = await generate({ mode: "real" });
  assert.equal(missing.status, 503);
  assert.equal((await missing.json()).code, "PROVIDER_NOT_CONFIGURED");
  process.env.DASHSCOPE_API_KEY = "mock";
  process.env.NODE_ENV = "production";
  assert.equal((await generate({ mode: "real" })).status, 503);
  assert.equal(row(db), undefined);
  assert.deepEqual(balances(), [500, 0]);
  assert.equal(calls.length, 0);
});

const { cleanExpired } = await import("../src/lib/retention.ts");
function clock(t, db) {
  let now = Date.parse("2026-12-31T23:59:00+08:00");
  t.mock.method(Date, "now", () => now);
  db.function("unixepoch", () => now / 1000);
  db.function("date", (stamp, offset) => {
    assert.equal(stamp, "now");
    assert.equal(offset, "+8 hours");
    return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  });
  return (seconds) => {
    now += seconds * 1000;
  };
}
test("23:59 Hong Kong submit, 00:01 completion, cost delta remains on original day", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  const tick = clock(t, db);
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  tick(120);
  process.env.WAN_ADMISSION = "closed";
  t.after(() => delete process.env.WAN_ADMISSION);
  await processJob(env, id);
  await processJob(env, id);
  assert.deepEqual(balances(), [425, 0]);
  const record = () => db.prepare("SELECT * FROM wan_cost_check").get();
  assert.equal(record().actual_cost_fen, null);
  assert.equal(record().budget_fen, 360);
  const bill = { ...action(id, "wan-cost"), actualCostFen: 500 };
  assert.ok((await adminAction(bill)).ok);
  assert.ok((await adminAction(bill)).ok);
  assert.equal((await adminAction({ ...bill, actualCostFen: 600 })).ok, false);
  assert.deepEqual([record().day, record().delta_fen, record().budget_fen], ["2026-12-31", 140, 500]);
  assert.equal(
    new Date(row(db).terminal_at * 1000 + 28800000).toISOString().slice(0, 16),
    "2027-01-01T00:01",
  );
  assert.equal(row(db).video_expires_at - row(db).terminal_at, 604800);
  reconcile(db);
});
test("two unknown orders across midnight retain holds until audited disposition", async (t) => {
  const { env, db, balances, files } = setup(t);
  globalThis.fixture = env;
  const tick = clock(t, db);
  db.exec(
    "INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('b','b','grant',150,'fixture'),('c','c','grant',150,'fixture')",
  );
  globalThis.fetch.mock.mockImplementation(async () => {
    throw Error("uncertain");
  });
  const a = await order(env, "a", key, input),
    b = await order(env, "b", key, input);
  await processJob(env, a.id);
  await processJob(env, b.id);
  tick(86401);
  await cleanExpired(env);
  assert.equal(files.size, 2);
  assert.deepEqual(balances(), [425, 75]);
  assert.equal(
    db
      .prepare(
        "SELECT sum(budget_fen) n FROM wan_cost_check WHERE day='2026-12-31' AND actual_cost_fen IS NULL",
      )
      .get().n,
    720,
  );
  await assert.rejects(order(env, "c", key, input), /concurrency/);
  const refund = action(a.id, "wan-refund");
  assert.ok((await adminAction(refund)).ok);
  assert.ok((await adminAction(refund)).ok);
  await processJob(env, a.id);
  assert.deepEqual(balances(), [500, 0]);
  const c = await order(env, "c", key, input);
  assert.equal(c.day, "2027-01-01");
  tick(86401);
  await cleanExpired(env);
  assert.ok(!files.has(a.id + ".json"));
  assert.ok(files.has(b.id + ".json"));
  reconcile(db);
});
test("resume is audited, pause version cannot replay, admission stays closed", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  db.exec("UPDATE wan_health SET failures=3,paused=1");
  const cmd = { ...action("", "wan-resume"), version: 1 };
  process.env.WAN_ADMISSION = "closed";
  t.after(() => delete process.env.WAN_ADMISSION);
  assert.equal((await adminAction({ ...cmd, reason: "" })).ok, false);
  assert.ok((await adminAction(cmd)).ok);
  assert.equal(db.prepare("SELECT paused FROM wan_health").get().paused, 0);
  assert.equal((await generate({ mode: "real" })).status, 503);
  db.exec("UPDATE wan_health SET paused=1");
  await adminAction(cmd);
  assert.equal(db.prepare("SELECT paused FROM wan_health").get().paused, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM admin_audit WHERE action='resume'").get().n, 1);
});
test("cleanup at 24h and 7d, missing R2 object and D1 retry preserve ledger", async (t) => {
  const { env, db, files, balances } = setup(t);
  globalThis.fixture = env;
  const tick = clock(t, db);
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  tick(16);
  await processJob(env, id);
  tick(86399);
  await cleanExpired(env);
  assert.equal(files.size, 2);
  tick(1);
  db.exec(
    "CREATE TRIGGER fail_marker BEFORE UPDATE OF input_removed_at ON wan_jobs BEGIN SELECT RAISE(ABORT,'marker'); END",
  );
  await assert.rejects(cleanExpired(env), /marker/);
  assert.equal(files.size, 1);
  assert.equal(row(db).input_removed_at, null);
  db.exec("DROP TRIGGER fail_marker");
  await cleanExpired(env);
  assert.ok(row(db).input_removed_at);
  tick(6 * 86400);
  const status = await GET(
    { headers: new Headers(), nextUrl: new URL("https://localhost/?download") },
    { params: Promise.resolve({ id }) },
  );
  assert.equal(status.status, 410);
  await assert.rejects(
    cleanExpired({
      ...env,
      DB: {
        prepare() {
          throw Error("offline");
        },
      },
    }),
    /offline/,
  );
  assert.equal(files.size, 1);
  await cleanExpired(env);
  await cleanExpired(env);
  assert.equal(files.size, 0);
  assert.deepEqual(balances(), [425, 0]);
  reconcile(db);
});
test("unknown result host is quarantined without retaining a signed URL, reviewed by ID only", async (t) => {
  const { env, db, due, balances } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  due();
  let downloads = 0,
    approved = false;
  globalThis.fetch.mock.mockImplementation(async (url, opts) => {
    assert.notEqual(opts.method, "POST");
    if (String(url).includes("/tasks/remote"))
      return Response.json({
        output: {
          task_status: "SUCCEEDED",
          video_url: approved
            ? "https://video.invalid/result"
            : "https://opaque.invalid/file?test=discard",
        },
      });
    downloads++;
    return new Response("0000ftypisom", {
      headers: { "content-length": "12", "content-type": "video/mp4" },
    });
  });
  await processJob(env, id);
  assert.equal(downloads, 0);
  assert.equal(row(db).review_host, "opaque.invalid");
  assert.equal(row(db).state, "unknown");
  assert.equal(row(db).provider_id, "remote");
  assert.ok(!JSON.stringify(row(db)).includes("discard"));
  assert.deepEqual(balances(), [425, 75]);
  approved = true;
  assert.ok((await adminAction(action(id, "wan-recheck"))).ok);
  await processJob(env, id);
  assert.equal(downloads, 1);
  assert.equal(row(db).state, "completed");
});
for (const issue of ["redirect", "expired", "oversize", "bad mp4", "timeout"]) {
  test("video " + issue + " never settles before verified copy", async (t) => {
    const { env, db, due, balances, files } = setup(t);
    globalThis.fixture = env;
    const tick = clock(t, db);
    const { id } = await order(env, "a", key, input);
    await processJob(env, id);
    due();
    globalThis.fetch.mock.mockImplementation(async (url, opts) => {
      assert.notEqual(opts.method, "POST");
      if (String(url).includes("/tasks/"))
        return Response.json({
          output: { task_status: "SUCCEEDED", video_url: "https://video.invalid/file" },
        });
      if (issue === "timeout") throw new DOMException("timeout", "TimeoutError");
      if (issue === "redirect") return Response.redirect("https://127.0.0.1");
      if (issue === "expired") return new Response(null, { status: 403 });
      return new Response("bad container", {
        headers: {
          "content-type": "video/mp4",
          "content-length": issue === "oversize" ? "33554433" : "13",
        },
      });
    });
    if (issue === "timeout") {
      await assert.rejects(processJob(env, id), /temporary/);
      assert.equal(row(db).state, "copying");
      tick(86401);
      await cleanExpired(env);
      assert.ok(files.has(id + ".json"));
      assert.ok((await adminAction(action(id, "wan-recheck"))).ok);
    } else {
      await processJob(env, id);
      assert.equal(row(db).state, "unknown");
    }
    assert.deepEqual(balances(), [425, 75]);
    assert.equal(row(db).result_url, null);
  });
}

test("orphan sweep skips fresh, unrelated and referenced inputs", async (t) => {
  const { env, files } = setup(t);
  const { id } = await order(env, "a", key, input);
  const old = "hw-" + crypto.randomUUID() + ".json",
    fresh = "hw-" + crypto.randomUUID() + ".json";
  for (const k of [old, fresh, "other.json"]) files.set(k, "unused");
  env.VIDEOS.list = async () => ({
    objects: [...files.keys()].map((key) => ({
      key,
      uploaded: key === fresh ? new Date() : new Date(0),
    })),
    truncated: false,
  });
  await cleanExpired(env);
  assert.ok(!files.has(old) && files.has(fresh) && files.has("other.json") && files.has(id + ".json"));
});

// Admin route + client state contract. Only this process's ephemeral database is used.
const adminRoute = await import("../src/app/api/admin/route.ts");
const {readAdmin} = await import("../src/app/admin/state.ts");
const adminRequest = (cookie="",action="",password="") => new Request("https://local.invalid/api/admin",{
 method:action?"POST":"GET",
 headers:{cookie,origin:"https://local.invalid","x-keylife-admin":"write","content-type":"application/json","x-admin-secret":password},
 body:action?JSON.stringify({action}):undefined
});
function consoleFixture(t){
 const {env,db}=setup(t);
 globalThis.fixture=env;
 process.env.ADMIN_SECRET=crypto.randomUUID();
 t.after(()=>{delete process.env.ADMIN_SECRET});
 return db;
}
async function loginConsole(){
 const res=await adminRoute.POST(adminRequest("","login",process.env.ADMIN_SECRET));
 assert.equal(res.status,200);
 return res.headers.get("set-cookie").split(";")[0];
}
const view = cookie=>readAdmin(()=>adminRoute.GET(adminRequest(cookie)));
test("admin missing configuration locks GET and POST",async t=>{
 consoleFixture(t);delete process.env.ADMIN_SECRET;
 assert.equal((await view()).kind,"unconfigured");
 assert.equal((await adminRoute.POST(adminRequest("","login"))).status,503);
});
for(const [label,status,body,kind] of [
 ["legacy 401",401,{},"unauthenticated"],
 ["configured 401",401,{configured:true},"unauthenticated"],
 ["permission",403,{configured:false},"error"],
 ["throttled",429,{},"error"],
 ["ordinary outage",503,{},"error"],
 ["server error",500,{configured:false},"error"],
 ["malformed success",200,{configured:true,overview:{}},"error"],
]){
 test("admin "+label,async()=>{
 const state=await readAdmin(async()=>Response.json(body,{status}));
 assert.equal(state.kind,kind);
 if(status===403)assert.match(state.message,/权限/);
 if(status===429)assert.match(state.message,/频繁/);
 });
}
test("admin non-JSON and network failures cannot grant access",async()=>{
 for(const request of [async()=>new Response("<html>"),async()=>{throw Error("offline")}]){
 assert.equal((await readAdmin(request)).kind,"error");
 }
});
test("admin authenticated 200 requires session",async t=>{
 consoleFixture(t);
 assert.equal((await view()).kind,"unauthenticated");
 assert.equal((await view(await loginConsole())).kind,"authenticated");
});
test("admin wrong password never issues session",async t=>{
 consoleFixture(t);
 const res=await adminRoute.POST(adminRequest("","login",crypto.randomUUID()));
 assert.equal(res.status,401);assert.equal(res.headers.has("set-cookie"),false);
});
test("admin expiry clears dashboard and denies write",async t=>{
 const db=consoleFixture(t),cookie=await loginConsole();
 db.exec("UPDATE sessions SET expires_at='2000-01-01'");
 const state=await view(cookie);
 assert.equal(state.kind,"unauthenticated");assert.ok(!state.data);
 assert.equal((await adminRoute.POST(adminRequest(cookie,"wan-refund"))).status,401);
});
test("admin logout revokes captured cookie",async t=>{
 consoleFixture(t);const cookie=await loginConsole();
 const res=await adminRoute.POST(adminRequest(cookie,"logout"));
 assert.match(res.headers.get("set-cookie"),/Max-Age=0/);
 assert.equal((await view(cookie)).kind,"unauthenticated");
 assert.equal((await adminRoute.POST(adminRequest(cookie,"wan-cost"))).status,401);
});
test("ordinary account cannot reuse a token as admin",async t=>{
 const db=consoleFixture(t);
 const token=crypto.randomUUID().replaceAll("-","").repeat(2);
 db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,'a','2099','now')").run(await digest(token));
 assert.equal((await view("__Host-keylife-admin="+token)).kind,"unauthenticated");
});
test("private API handlers set cache policy without Worker wrapper, including faults", async (t) => {
  const { env } = setup(t);
  globalThis.fixture = env;
  const { privateApi } = await import("../src/lib/private-api.ts");
  for (const res of [
    await generate({ mode: "demo" }),
    await generate({ model: "unknown" }),
    await privateApi(async () => {
      throw Error("offline");
    })(),
  ]) {
    assert.match(res.headers.get("cache-control"), /private, no-store/);
    assert.equal(res.headers.get("cdn-cache-control"), "no-store");
    assert.equal(res.headers.get("cloudflare-cdn-cache-control"), "no-store");
  }
});
test("origin required before hold, invalid origins and request-host substitution rejected", async (t) => {
  const { env, db, balances, calls } = setup(t);
  globalThis.fixture = env;
  const headers = { host: "other.invalid", "x-forwarded-host": "other.invalid" };
  for (const origin of [
    "",
    "http://preview.invalid",
    "https://host.invalid/path",
    "https://127.0.0.1",
    "https://[::1]",
    "https://a.invalid?x",
    "https://demo.invalid:8443",
    "https://user@demo.invalid",
  ]) {
    process.env.APP_ORIGIN = origin;
    assert.equal((await generate({ mode: "real" }, headers)).status, 503);
    assert.equal((await (await mode.GET()).json()).providers.wan, false);
  }
  assert.deepEqual(balances(), [500, 0]);
  assert.equal(row(db), undefined);
  process.env.APP_ORIGIN = "https://approved.example.invalid/";
  const { id } = await (await generate({}, headers)).json();
  await processJob(env, id);
  const media = new URL(JSON.parse(calls[0][1].body).input.media[0].url);
  assert.equal(media.origin, "https://approved.example.invalid");
  media.hostname = "approved.example.invalid.other.invalid";
  await assert.rejects(submitBailianWan({ ...input, frameUrl: media.href }), /frame/);
  assert.equal(calls.length, 1);
});
test("legacy and unknown model IDs cannot create paid orders, mismatched resolution rejected", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  for (const fields of [
    { model: "wan2.2" },
    { model: "unknown" },
    { model: "happywan480", resolution: "720P" },
    { model: "happywan-720", resolution: "480P" },
  ])
    assert.equal((await generate(fields)).status, 400);
  assert.equal((await (await generate({ model: "seedance-2.5" })).json()).mode, "mock");
  assert.equal((await generate({ model: "seedance-2.5", mode: "real" })).status, 503);
  assert.deepEqual(balances(), [500, 0]);
  assert.equal(row(db), undefined);
});
test("720P ID survives status and history", async (t) => {
  const { env } = setup(t);
  globalThis.fixture = env;
  const { id } = await (await generate({ model: "happywan-720", expectedCredits: "150" })).json();
  const req = { headers: new Headers(), nextUrl: new URL("https://localhost/") };
  const history = await import("../src/app/api/history/route.ts");
  assert.equal((await (await history.GET(req)).json()).items[0].model, "happywan-720");
  assert.equal(
    (await (await GET(req, { params: Promise.resolve({ id }) })).json()).model,
    "happywan-720",
  );
});
test("incomplete paid schema with all bindings fails closed, demo remains available", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  db.exec("DROP TRIGGER finish");
  const before = db.prepare("PRAGMA schema_version").get().schema_version;
  assert.equal((await generate()).status, 503);
  assert.equal((await credits.POST(new Request("https://local.invalid"))).status, 503);
  assert.equal((await (await mode.GET()).json()).mode, "mock");
  assert.equal((await (await generate({ mode: "demo" })).json()).mode, "mock");
  assert.equal(db.prepare("PRAGMA schema_version").get().schema_version, before);
  assert.deepEqual(balances(), [500, 0]);
});
test("refund during R2 put removes residual video, preserves cost and single refund", async (t) => {
  const { env, db, files, balances, due } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  due();
  const put = env.VIDEOS.put;
  env.VIDEOS.put = async (k, v) => {
    assert.ok((await adminAction({ ...action(id, "wan-cost"), actualCostFen: 150 })).ok);
    assert.ok((await adminAction(action(id, "wan-refund"))).ok);
    await put(k, v);
  };
  await processJob(env, id);
  await processJob(env, id);
  assert.ok(!files.has(id + ".mp4"));
  assert.equal(row(db).actual_cost_fen, 150);
  assert.deepEqual(balances(), [500, 0]);
  reconcile(db);
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind='refund'").get().n, 1);
});
test("crashed late put after refund marker swept twice without deleting unrelated objects", async (t) => {
  const { env, db, files, balances, due } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  due();
  const put = env.VIDEOS.put;
  env.VIDEOS.put = async (k, v) => {
    assert.ok((await adminAction(action(id, "wan-refund"))).ok);
    await cleanExpired(env);
    await put(k, v);
    throw Error("crash after write");
  };
  await assert.rejects(processJob(env, id), /crash/);
  assert.ok(files.has(id + ".mp4"));
  assert.ok(row(db).video_removed_at);
  const other = "hw-" + crypto.randomUUID() + ".mp4";
  files.set(other, "unowned");
  env.VIDEOS.list = async () => ({
    objects: [...files.keys()].map((key) => ({ key, uploaded: new Date() })),
    truncated: false,
  });
  await cleanExpired(env);
  await cleanExpired(env);
  assert.ok(files.has(other));
  assert.ok(!files.has(id + ".mp4"));
  assert.deepEqual(balances(), [500, 0]);
  reconcile(db);
});
test("lost settlement response retains completed MP4 and repeated cleanup protects delivery", async (t) => {
  const { env, db, files, balances, due } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  due();
  const prepare = env.DB.prepare;
  env.DB.prepare = (sql) =>
    sql.includes("SET state='completed'")
      ? {
          bind: (...a) => ({
            first: async () => {
              await prepare(sql)
                .bind(...a)
                .first();
              throw Error("lost response");
            },
          }),
        }
      : prepare(sql);
  await processJob(env, id);
  env.VIDEOS.list = async () => ({
    objects: [{ key: id + ".mp4", uploaded: new Date(0) }],
    truncated: false,
  });
  await cleanExpired(env);
  await cleanExpired(env);
  assert.equal(row(db).state, "completed");
  assert.ok(files.has(id + ".mp4"));
  assert.deepEqual(balances(), [425, 0]);
  reconcile(db);
});
test("admin login failures atomically throttle per trusted IP; expiry and successful reset", async (t) => {
  const db = consoleFixture(t);
  const attempt = (correct = false, ip = "192.0.2.1") => {
    const req = adminRequest("", "login", correct ? process.env.ADMIN_SECRET : crypto.randomUUID());
    req.headers.set("cf-connecting-ip", ip);
    req.headers.set("x-forwarded-for", crypto.randomUUID());
    return adminRoute.POST(req);
  };
  const results = await Promise.all(Array.from({ length: 12 }, () => attempt()));
  assert.equal(results.filter((r) => r.status === 401).length, 5);
  assert.equal(results.filter((r) => r.status === 429).length, 7);
  assert.equal((await attempt(true)).status, 429);
  assert.equal((await attempt(true, "192.0.2.2")).status, 200);
  db.exec("UPDATE auth_rate_limits SET window_start='2000-01-01'");
  assert.equal((await attempt()).status, 401);
  assert.equal((await attempt(true)).status, 200);
  assert.equal(db.prepare("SELECT max(fail_count) n FROM auth_rate_limits").get().n, 0);
});
