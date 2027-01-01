import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync,readdirSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(name, ctx, next) {
    return next(["./bailian", "./paid", "./paid-env", "./xpivot", "./provider-router", "./storage", "./models", "./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./eva", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
  },
});
const { generationEnabled, isBailianConfigured, submitBailianWan } = await import("../src/lib/bailian.ts");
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
  process.env.WAN_ADMISSION = "open";
  process.env.PAID_ACCESS = "public";
  delete process.env.PAID_INTERNAL_USER_IDS; delete process.env.PAID_INTERNAL_EMAILS;
  for (const k of ["XPIVOT_ENABLED","XPIVOT_ADMISSION","XPIVOT_API_KEY","XPIVOT_MOCK","XPIVOT_BASE_URL","XPIVOT_DOWNLOAD_HOSTS"]) delete process.env[k];
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of [
    "0001_init",
    "0002_auth",
    "0007_auth_security",
    "0008_credits",
    "0009_paid_safety",
    "0010_delivery",
    "0011_xpivot",
    "0012_xpivot_health",
    "0013_xpivot_models",
    "0014_seedance25_per_request",
    "0015_seedance25_720_price",
    "0016_redeem90_cny",
    "0017_seedance25_tiers",
    "0018_seedance25_duration_aspect", "0030_wan_prompt", "0038_registration_codes",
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
test("90-credit code redeems once (E-7.11)", async (t) => {
  const { env, db, balances } = setup(t);
  db.prepare("INSERT INTO redemption_codes(id,code_hash,credits,created_at) VALUES('v90',?,90,'')").run(await digest("voucher90"));
  assert.ok(await redeem(env.DB, "a", "voucher90"));
  await redeem(env.DB, "a", "voucher90"); // replay must not credit again
  assert.deepEqual(balances(), [590, 0]);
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
    "export const isMailConfigured=()=>true,enqueueMail=async(e,p,s,b)=>{globalThis.mail=b;return {status:globalThis.failMail?'failed':'sent'}},siteUrl=()=>'https://local.invalid',mailSendStats=async()=>({lastHour:0,lastDay:0}),listMailJobs=()=>[], mailQueueStats=()=>null, retryPendingMail=()=>null",
  "@/lib/db": `export const getDb=async()=>globalThis.fixture.DB,getDatabaseKind=()=>"d1",listUserTasks=async()=>[],listModerationLogs=()=>[], saveTaskToDb=async()=>{},saveModerationLog=async()=>{},
    getTaskFromDb=async()=>null,updateTaskInDb=async()=>{},hasDatabase=async()=>true,runBatch=async(db,ss)=>{if(typeof db.batch==="function")return db.batch(ss);const o=[];for(const s of ss)o.push(await s.run());return o},batchChanges=r=>r?.meta?.changes??r?.changes`,
  "@/lib/mj": "export const isMjConfigured=()=>false",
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
// /api/mode caches its DB snapshot for 30s; tests mutate the DB between
// calls, so reset the snapshot to simulate cache expiry.
const modeGET = (...args) => { mode.__resetModeSnapshotCache(); return mode.GET(...args); };
const { adminOverview } = await import("../src/lib/admin.ts");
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
  assert.equal((await (await modeGET(new Request("https://localhost/api/mode"))).json()).providers, undefined);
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
const target = "10000000-0000-4000-8000-000000000001";
async function userFixture(t) {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations")
    .filter((x) => x.endsWith(".sql"))
    .sort())
    db.exec(readFileSync("migrations/" + file, "utf8"));
  db.prepare(
    "INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at) VALUES(?, 'account@example.invalid','','',datetime('now'),'yes')",
  ).run(target);
  db.prepare(
    "INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES(?,'initial','grant',500,'seed')",
  ).run(target);
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              run: () => db.prepare(sql).run(...args),
              first: async () => db.prepare(sql).get(...args),
              all: async () => ({ results: db.prepare(sql).all(...args) }),
            };
          },
        };
      },
      async batch(ss) {
        db.exec("begin");
        try {
          const rows = ss.map((s) => s.run());
          db.exec("commit");
          return rows;
        } catch (e) {
          db.exec("rollback");
          throw e;
        }
      },
    },
  };
  globalThis.fixture = env;
  process.env.ADMIN_SECRET = crypto.randomUUID();
  process.env.ADMIN_USERS_MODE = "write";
  t.after(() => {
    db.close();
    delete process.env.ADMIN_USERS_MODE;
    delete process.env.ADMIN_SECRET;
  });
  const { digest } = await import("../src/lib/admin-session.ts");
  const token = "a".repeat(64),
    key = digest(token);
  db.prepare(
    "insert into sessions(token_hash,user_id,expires_at,created_at) values(?,'admin:console','2099-01-01','')",
  ).run(key);
  const { queryUsers } = await import("../src/lib/admin-user-read.ts");
  const query = (path, body = {}) => queryUsers(env.DB, path, body);
  const intent = async (delta, action = "credits-adjust") => {
    const { revision, availableT, frozenT } = await query([target]);
    return {
      action,
      userId: target,
      confirmed: true,
      revision,
      requestId: crypto.randomUUID(),
      reason: "工单核查",
      ...(action === "credits-adjust"
        ? { delta, expectedAvailableT: availableT, expectedFrozenT: frozenT }
        : {}),
    };
  };
  return {
    env,
    db,
    intent,
    query,
    key,
    cookie: "__Host-keylife-admin=" + token,
    balances: () => Object.values(db.prepare("select credits,frozen from users where id=?").get(target)),
  };
}
test("admin issuance, redemption and idempotent adjustment", async (t) => {
  const { adminAction } = await import("../src/lib/admin.ts");
  const { env, balances,intent,key } = await userFixture(t);
  globalThis.fixture = env;
  const { code } = await adminAction({
    action: "code-create",
    requestId: crypto.randomUUID(),
    reason: "test issue",
    credits: 75,
  });
  await redeem(env.DB, target, code);
  const adjust = {
    action: "credits-adjust",
    reason: "reviewed",
    ...await intent(-100),
    requestId: crypto.randomUUID(),
    delta: -100,
  };
  assert.ok((await adminAction(adjust,key)).ok);
  assert.ok((await adminAction(adjust,key)).ok);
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
  const catalog = await (await modeGET(new Request("https://localhost/api/mode"))).json();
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
test("10 concurrent 75 credit holds on 250, user 1 and global 2", async (t) => {
  const { env, db, balances } = setup(t);
  // Enough for three orders: the concurrency limit must win before balance does.
  db.exec(`INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','adj','remove',250,'fixture'),('b','b','grant',100,'fixture'),('c','c','grant',100,'fixture')`);
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) => order(env, "a", key + i, input)),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  for (const r of results) if (r.status === "rejected") assert.match(r.reason.message, /concurrency/);
  assert.deepEqual(balances(), [175, 75]);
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
    for (let n = 0; n < 4; n++) {
      due();
      await processJob(env, id);
    }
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
  assert.equal((await auth.registerUser(email)).status, 202);
  assert.equal((await auth.loginUser(email, password, "ip")).status, 401);
  const code = globalThis.mail.match(/\d{6}/)[0];
  assert.equal(await auth.completeRegistration(email, password, code), true);
  assert.equal(await auth.completeRegistration(email, password, code), false);
  const before = await auth.loginUser(email, password, "ip");
  assert.equal(before.user.credits, 0);
  assert.equal(auth.requireVerified({...before.user, emailVerified:false}).status, 403);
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
  const { env, db, balances,intent,key } = await userFixture(t);
  globalThis.fixture = env;
  const { checkAdmin } = await import("../src/lib/admin.ts");

  assert.equal(checkAdmin(new Request("https://local.invalid")), false);
  assert.equal(
    checkAdmin(new Request("https://local.invalid", { headers: { "x-admin-secret": process.env.ADMIN_SECRET } })),
    true,
  );
  const change = {...await intent(30),reason:""};
  assert.equal((await adminAction(change,key)).ok, false);
  assert.deepEqual(balances(), [500, 0]);
  assert.ok((await adminAction({ ...change, reason: "correction" },key)).ok);
  assert.equal((await adminAction({ ...change, reason: "correction", delta: -30 },key)).ok, false);
  assert.deepEqual(balances(), [530, 0]);
  reconcile(db);
});
test("unknown can only recheck existing provider id, never POST again", async (t) => {
  const { env, db, due, mock, calls } = setup(t);
  globalThis.fixture = env;
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  mock.state = "UNKNOWN";
  for (let n = 0; n < 4; n++) {
    due();
    await processJob(env, id);
    assert.equal(row(db).state, n < 3 ? "polling" : "unknown");
  }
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
test("retention persists the raw B2 cursor, retries a failed page and resets only at the end", async (t) => {
  const { db, env } = setup(t);
  const { b2Storage, b2Config } = await import("../src/lib/storage.ts");
  const checkpoint = () => db.prepare("SELECT cursor FROM wan_cleanup_cursor WHERE id=1").get().cursor;
  const cfg = b2Config({
    B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com", B2_REGION: "us-east-005", B2_BUCKET: "test-bucket",
    B2_KEY_ID: crypto.randomUUID(), B2_APPLICATION_KEY: crypto.randomUUID(),
  });
  let calls = 0;
  const token = "a +/=%2B&中";
  env.VIDEOS = b2Storage(cfg, async (url) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get("max-keys"), "6");
    assert.equal(params.get("continuation-token"), calls === 0 ? null : token);
    calls++;
    if (calls === 2) return new Response(null, { status: 503 });
    return new Response("<ListBucketResult>" + (calls === 1
      ? "<IsTruncated>true</IsTruncated><NextContinuationToken>a +/=%2B&amp;中</NextContinuationToken>"
      : "<IsTruncated>false</IsTruncated>") + "</ListBucketResult>");
  });
  await cleanExpired(env);
  assert.equal(checkpoint(), token);
  await assert.rejects(cleanExpired(env), /storage_list_503/);
  assert.equal(checkpoint(), token);
  await cleanExpired(env);
  assert.equal(checkpoint(), null);
  assert.equal(calls, 3);
});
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
  t.after(() => { process.env.WAN_ADMISSION = "open"; });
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
  t.after(() => { process.env.WAN_ADMISSION = "open"; });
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
const adminRequest = (cookie="",action="",password="",extra={}) => new Request("https://keylife.cyou/api/admin",{
 method:action?"POST":"GET",
 headers:{cookie,origin:"https://keylife.cyou","x-keylife-admin":"write","content-type":"application/json","x-admin-secret":password},
 body:action?JSON.stringify({action,...extra}):undefined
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
    assert.equal((await (await modeGET(new Request("https://localhost/api/mode"))).json()).providers, undefined);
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
  assert.equal((await generate({ model: "seedance-2.5" })).status, 400);
  assert.equal((await generate({ model: "seedance-2.5", mode: "real" })).status, 400);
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
test("history distinguishes a legacy database from a failed readiness probe", async (t) => {
  const { env } = setup(t);
  const history = await import("../src/app/api/history/route.ts");
  const legacy = new DatabaseSync(":memory:");
  t.after(() => legacy.close());
  for (const name of ["0001_init", "0002_auth", "0007_auth_security"])
    legacy.exec(readFileSync("migrations/" + name + ".sql", "utf8"));
  const before = legacy.prepare("PRAGMA schema_version").get().schema_version;
  globalThis.fixture = { ...env, DB: {
    prepare(sql) {
      const stmt = legacy.prepare(sql);
      return { bind: () => ({ first: async () => stmt.get() }) };
    },
  } };
  const request = () => new Request("https://local.invalid/api/history");
  assert.equal((await history.GET(request())).status, 200);
  assert.equal((await generate()).status, 503);
  assert.equal(legacy.prepare("PRAGMA schema_version").get().schema_version, before);
  globalThis.fixture = { DB: { prepare() { throw Error("offline"); } } };
  assert.equal((await history.GET(request())).status, 503);
});
test("incomplete paid schema with all bindings fails closed, demo remains available", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  db.exec("DROP TRIGGER finish");
  const before = db.prepare("PRAGMA schema_version").get().schema_version;
  assert.equal((await generate()).status, 503);
  assert.equal((await credits.POST(new Request("https://local.invalid"))).status, 503);
  assert.equal((await (await modeGET(new Request("https://localhost/api/mode"))).json()).mode, "mock");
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

test("WAN_ADMISSION must be explicitly open", async (t) => {
  setup(t);
  for (const value of [undefined, "", "closed", "true", "OPEN"]) {
    if (value === undefined) delete process.env.WAN_ADMISSION;
    else process.env.WAN_ADMISSION = value;
    assert.equal(generationEnabled(), false, String(value));
  }
  process.env.WAN_ADMISSION = "open";
  for (const k of ["XPIVOT_ENABLED","XPIVOT_ADMISSION","XPIVOT_API_KEY","XPIVOT_MOCK","XPIVOT_BASE_URL","XPIVOT_DOWNLOAD_HOSTS"]) delete process.env[k];
  assert.equal(generationEnabled(), true);
});
test("missing admin_audit blocks high-impact admin writes with 503, ordinary demo unaffected", async (t) => {
  const db = consoleFixture(t);
  const cookie = await loginConsole();
  db.exec("INSERT INTO hot_prompts(rank,title,category,prompt) VALUES(1,'keep','x','y')");
  const id = db.prepare("SELECT id FROM hot_prompts").get().id;
  db.exec("DROP TABLE admin_audit");
  const state = await view(cookie);
  assert.equal(state.kind, "authenticated");
  assert.equal(state.data.overview.databaseUpgradePending, true);
  const res = await adminRoute.POST(adminRequest(cookie, "hot-delete", "", {
    id, reason: "old db", requestId: crypto.randomUUID(),
  }));
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.code, "DATABASE_UPGRADE_PENDING");
  assert.match(body.error, /数据库升级待完成/);
  assert.equal(db.prepare("SELECT count(*) n FROM hot_prompts WHERE id=?").get(id).n, 1);
  assert.equal((await (await generate({ mode: "demo" }, { guest: "1" })).json()).mode, "mock");
});

const xpivot = await import("../src/lib/xpivot.ts");
const { routeModel } = await import("../src/lib/provider-router.ts");
test("xpivot defaults off; key presence never enables real calls", async (t) => {
  setup(t);
  assert.equal(xpivot.xpivotRealEnabled(), false);
  assert.equal(xpivot.xpivotUnavailable(), "XPIVOT_DISABLED");
  process.env.XPIVOT_API_KEY = "fixture-only";
  assert.equal(xpivot.xpivotRealEnabled(), false);
  process.env.XPIVOT_ENABLED = "true";
  process.env.XPIVOT_ADMISSION = "open";
  // Explicit enable + admission open + key = real transport armed
  // (no call made here); admission closed keeps it off.
  assert.equal(xpivot.xpivotRealEnabled(), true);
  process.env.XPIVOT_ADMISSION = "closed";
  assert.equal(xpivot.xpivotRealEnabled(), false);
  await assert.rejects(xpivot.realXpivotAdapter.submit({ ...input }), /disabled/);
  delete process.env.XPIVOT_ENABLED; delete process.env.XPIVOT_ADMISSION; delete process.env.XPIVOT_API_KEY;
  assert.deepEqual(routeModel("xpivot-seedance-480"), {
    modelId: "xpivot-seedance-480", provider: "xpivot",
    priceModel: "xpivot-seedance", resolution: "480P", duration: 5, credits: 75,
  });
  assert.equal(routeModel("seedance-2.5"), null);
});
test("xpivot route disabled returns 503 without deduction", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  const res = await generate({ model: "xpivot-seedance-480", mode: "real" });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "XPIVOT_DISABLED");
  assert.equal((await generate({ model: "xpivot-seedance-480", resolution: "720P" })).status, 400);
  assert.equal(db.prepare("SELECT count(*) n FROM wan_jobs").get().n, 0);
  assert.deepEqual(balances(), [500, 0]);
});
test("xpivot mock order reuses credits, queue and delivery", async (t) => {
  const { env, db, balances, files, queue, due } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  const res = await generate({ model: "xpivot-seedance-480", mode: "real" });
  assert.equal(res.status, 200);
  const { id, mode, credits } = await res.json();
  assert.equal(mode, "xpivot");
  assert.equal(credits, 75);
  assert.ok(id.startsWith("xp-"));
  assert.deepEqual(balances(), [425, 75]);
  const job = db.prepare("SELECT * FROM wan_jobs WHERE id=?").get(id);
  assert.equal(job.provider, "xpivot");
  assert.equal(job.reserved_cost_fen, 72);
  assert.equal(job.estimated_model_cost_fen, 60);
  await processJob(env, id);
  assert.equal(db.prepare("SELECT state FROM wan_jobs WHERE id=?").get(id).state, "polling");
  due();
  await processJob(env, id);
  assert.equal(db.prepare("SELECT state FROM wan_jobs WHERE id=?").get(id).state, "completed");
  assert.ok(files.has(id + ".mp4"));
  assert.deepEqual(balances(), [425, 0]);
  assert.ok(queue.length >= 1);
  const status = await GET(
    { headers: new Headers({ user: "a" }), nextUrl: new URL("https://localhost/") },
    { params: Promise.resolve({ id }) },
  );
  assert.equal((await status.json()).model, "xpivot-seedance-480");
});
test("xpivot concurrency 1 and daily budget ¥5 enforced in reserve trigger", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  db.exec("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('b','seed-b','grant',500,'fixture')");
  const route = { provider: "xpivot", priceModel: "xpivot-seedance" };
  const first = await order(env, "a", key, input, 75, route);
  await assert.rejects(order(env, "b", key + "2", input, 75, route), /concurrency/);
  await processJob(env, first.id);
  db.exec("UPDATE wan_jobs SET state='failed',reason='provider_failed' WHERE id='" + first.id + "'");
  // Reservations ¥0.72 each count toward ¥5/day: 6 fit (¥4.32), 7th exceeds.
  for (let i = 0; i < 5; i++) {
    const j = await order(env, "b", key + "bud" + i, input, 75, route);
    db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='${j.id}';
      UPDATE wan_jobs SET state='polling',provider_id='p-${j.id}' WHERE id='${j.id}';
      UPDATE wan_jobs SET state='failed',reason='provider_failed' WHERE id='${j.id}'`);
    db.exec("UPDATE xpivot_health SET failures=0,paused=0 WHERE id=1");
  }
  await assert.rejects(order(env, "b", key + "bud9", input, 75, route), /budget/);
});

// --- GPT review P0/P1 hardening ---
test("xpivot unconnected never falls back to demo, any intent", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  for (const fields of [
    { model: "xpivot-seedance-480" },
    { model: "xpivot-seedance-480", mode: "demo" },
    { model: "xpivot-seedance-480", mode: "real" },
  ]) {
    const res = await generate(fields);
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /接入中/);
  }
  assert.equal(db.prepare("SELECT count(*) n FROM wan_jobs").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM generation_tasks").get().n, 0);
  assert.deepEqual(balances(), [500, 0]);
});
test("mock isolation: production env, stray XPIVOT_MOCK and key cannot generate or deduct", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  const combos = [
    { NODE_ENV: "production", XPIVOT_MOCK: "1" },
    { NODE_ENV: "test", XPIVOT_ENABLED: "true", XPIVOT_ADMISSION: "closed", XPIVOT_API_KEY: "fixture" },
    { NODE_ENV: "development", XPIVOT_MOCK: "1" },
  ];
  for (const combo of combos) {
    for (const k of ["XPIVOT_ENABLED", "XPIVOT_ADMISSION", "XPIVOT_API_KEY", "XPIVOT_MOCK"]) delete process.env[k];
    Object.assign(process.env, combo);
    assert.equal(xpivot.xpivotMockEnabled(), false, JSON.stringify(combo));
    assert.equal(xpivot.xpivotRealEnabled(), false);
    await assert.rejects(xpivot.xpivotAdapter().submit({ ...input }), /disabled/);
    const res = await generate({ model: "xpivot-seedance-480", mode: "real" });
    assert.equal(res.status, 503);
    const demo = await generate({ model: "xpivot-seedance-480", mode: "demo" });
    assert.equal(demo.status, 503);
  }
  process.env.NODE_ENV = "test";
  assert.equal(db.prepare("SELECT count(*) n FROM wan_jobs").get().n, 0);
  assert.deepEqual(balances(), [500, 0]);
});
test("xpivot concurrent orders: exactly one wins, budgets never exceeded", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  for (const u of ["b", "c"])
    db.prepare("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES(?,?,'grant',500,'fixture')").run(u, "seed-" + u);
  const route = { provider: "xpivot", priceModel: "xpivot-seedance" };
  const users = ["a", "b", "c", "a", "b", "c", "a", "b", "c", "a"];
  const results = await Promise.allSettled(
    users.map((u, i) => order(env, u, key + "x" + i, input, 75, route)),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  for (const r of results.filter((r) => r.status === "rejected"))
    assert.match(String(r.reason), /concurrency|budget/);
  const agg = db.prepare(
    "SELECT count(*) n, sum(reserved_cost_fen) fen FROM wan_jobs WHERE provider='xpivot'",
  ).get();
  assert.equal(agg.n, 1);
  assert.ok(agg.fen <= 500);
});
test("site daily budget ¥30 and xpivot single cap ¥4 enforced", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  db.exec("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('a','seed-big','grant',5000,'fixture')");
  const fail = (id) => db.exec(
    `UPDATE wan_jobs SET state='sending' WHERE id='${id}';
     UPDATE wan_jobs SET state='polling',provider_id='p-${id}' WHERE id='${id}';
     UPDATE wan_jobs SET state='failed',reason='provider_failed' WHERE id='${id}'`);
  // 4 × HappyWan 720P reservations of ¥7.20 = ¥28.80 of the ¥30 site cap.
  for (let i = 0; i < 4; i++) {
    const job = await order(env, "a", key + "s" + i, { ...input, resolution: "720P" }, 150);
    fail(job.id);
    db.exec("UPDATE wan_health SET failures=0,paused=0 WHERE id=1"); // isolate budget from health pause
  }
  await assert.rejects(order(env, "a", key + "s9", { ...input, resolution: "720P" }, 150), /budget/);
  // Tampered quote pushing one xpivot task over the ¥4 single cap is refused.
  db.exec("UPDATE model_prices SET overhead_bps=60000 WHERE model='xpivot-seedance'");
  const route = { provider: "xpivot", priceModel: "xpivot-seedance" };
  await assert.rejects(order(env, "a", key + "cap", input, 75, route), /budget|quote/);
});
test("0010 -> 0011 -> 0012 rehearsal preserves legacy rows and defaults", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of ["0001_init", "0002_auth", "0007_auth_security", "0008_credits"])
    db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  db.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('old','old@example.invalid','','','','yes',100);
    INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,cost_fen)
    VALUES('oldjob','old','fixture','fp','480P',5,75,750)`);
  for (const file of ["0009_paid_safety", "0010_delivery"]) db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  const before = db.prepare("SELECT credits,frozen FROM users WHERE id='old'").get();
  for (const file of ["0011_xpivot", "0012_xpivot_health"]) db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  const job = db.prepare("SELECT provider,model_id,state,reserved_cost_fen FROM wan_jobs WHERE id='oldjob'").get();
  assert.deepEqual({ ...job }, { provider: "happywan", model_id: "happywan", state: "unknown", reserved_cost_fen: 750 });
  assert.deepEqual({ ...db.prepare("SELECT credits,frozen FROM users WHERE id='old'").get() }, { ...before });
  assert.equal(db.prepare("SELECT credits FROM model_prices WHERE model='xpivot-seedance'").get().credits, 75);
  assert.equal(db.prepare("SELECT paused FROM xpivot_health WHERE id=1").get().paused, 0);
});
test("every high-impact admin action returns 503 when admin_audit is missing", async (t) => {
  const db = consoleFixture(t);
  const cookie = await loginConsole();
  db.exec("DROP TABLE admin_audit");
  const actions = [
    "wan-resume", "xpivot-resume", "wan-refund", "wan-cost", "wan-recheck",
    "credits-adjust", "code-create", "hot-create", "hot-update", "hot-delete", "mail-retry",
  ];
  for (const action of actions) {
    const res = await adminRoute.POST(adminRequest(cookie, action, "", {
      id: 1, jobId: "x", userId: "a", delta: 75, credits: 75, version: 0,
      title: "t", prompt: "p", actualCostFen: 1,
      reason: "old db", requestId: crypto.randomUUID(),
    }));
    assert.equal(res.status, 503, action);
    assert.equal((await res.json()).code, "DATABASE_UPGRADE_PENDING", action);
  }
});
test("xpivot health pauses only xpivot after two failures; audited resume restores", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  db.exec("INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('b','seed-b','grant',500,'fixture')");
  const route = { provider: "xpivot", priceModel: "xpivot-seedance" };
  const failJob = async (user, k) => {
    const job = await order(env, user, k, input, 75, route);
    db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='${job.id}';
      UPDATE wan_jobs SET state='polling',provider_id='p-${job.id}' WHERE id='${job.id}';
      UPDATE wan_jobs SET state='failed',reason='provider_failed' WHERE id='${job.id}'`);
    return job;
  };
  await failJob("a", key + "h1");
  assert.equal(db.prepare("SELECT paused FROM xpivot_health WHERE id=1").get().paused, 0);
  // Daily ¥5 budget would block a second same-day order, so roll the day
  // on the failed row to isolate the health behaviour.
  db.exec("DROP TRIGGER lock_snapshot; UPDATE wan_jobs SET day='2000-01-01' WHERE provider='xpivot'");
  await failJob("b", key + "h2");
  const health = db.prepare("SELECT failures,paused,pause_version FROM xpivot_health WHERE id=1").get();
  assert.equal(health.paused, 1);
  assert.equal(db.prepare("SELECT paused FROM wan_health WHERE id=1").get().paused, 0);
  db.exec("DROP TRIGGER IF EXISTS lock_snapshot; UPDATE wan_jobs SET day='2000-01-01' WHERE provider='xpivot'");
  await assert.rejects(order(env, "a", key + "h3", input, 75, route), /paused/);
  // HappyWan is unaffected: no automatic supplier switching either way.
  const hw = await order(env, "a", key + "hw", input, 75);
  assert.equal(hw.provider, "happywan");
  db.exec(`UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id='${hw.id}'`);
  const resume = { action: "xpivot-resume", version: health.pause_version, reason: "checked", requestId: crypto.randomUUID() };
  assert.ok((await adminAction(resume)).ok);
  assert.ok((await adminAction(resume)).ok); // idempotent replay
  assert.equal(db.prepare("SELECT paused FROM xpivot_health WHERE id=1").get().paused, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM admin_audit WHERE action='resume' AND user_id='model:xpivot'").get().n, 1);
  const again = await order(env, "a", key + "h4", input, 75, route);
  assert.equal(again.provider, "xpivot");
  assert.ok(balances()[1] >= 75);
});
test("xpivot price snapshot locked; failure refunds, unknown holds, success settles", async (t) => {
  const { env, db, balances, due } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  const route = { provider: "xpivot", priceModel: "xpivot-seedance" };
  const job = await order(env, "a", key + "snap", input, 75, route);
  db.exec("UPDATE model_prices SET credits=999,output_rate_fen=999 WHERE model='xpivot-seedance'");
  const snap = db.prepare("SELECT credits,reserved_cost_fen,output_rate_fen FROM wan_jobs WHERE id=?").get(job.id);
  assert.deepEqual({ ...snap }, { credits: 75, reserved_cost_fen: 72, output_rate_fen: 12 });
  assert.throws(() => db.exec(`UPDATE wan_jobs SET credits=1 WHERE id='${job.id}'`), /locked/);
  // Provider failure: full refund of the frozen 75.
  db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='${job.id}';
    UPDATE wan_jobs SET state='polling',provider_id='p1' WHERE id='${job.id}';
    UPDATE wan_jobs SET state='failed',reason='provider_failed' WHERE id='${job.id}'`);
  assert.deepEqual(balances(), [500, 0]);
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind='refund' AND ref=?").get(job.id).n, 1);
  // Unknown outcome: credits stay frozen, no refund, no settle.
  db.exec("UPDATE model_prices SET credits=75,output_rate_fen=12 WHERE model='xpivot-seedance'");
  db.exec("DROP TRIGGER IF EXISTS lock_snapshot; UPDATE wan_jobs SET day='2000-01-01' WHERE provider='xpivot'");
  const job2 = await order(env, "a", key + "unk", input, 75, route);
  db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='${job2.id}';
    UPDATE wan_jobs SET state='unknown',reason='submit_uncertain' WHERE id='${job2.id}'`);
  assert.deepEqual(balances(), [425, 75]);
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE ref=? AND kind IN ('refund','settle')").get(job2.id).n, 0);
  // Success settles exactly once.
  db.exec(`UPDATE wan_jobs SET state='failed',manual_ref='${crypto.randomUUID()}',reason='admin refund' WHERE id='${job2.id}'`);
  db.exec("UPDATE xpivot_health SET failures=0,paused=0 WHERE id=1"); // isolate refund semantics from health pause
  db.exec("DROP TRIGGER IF EXISTS lock_snapshot; UPDATE wan_jobs SET day='2000-01-01' WHERE provider='xpivot'");
  const job3 = await order(env, "a", key + "ok", input, 75, route);
  await processJob(env, job3.id);
  due();
  await processJob(env, job3.id);
  assert.equal(db.prepare("SELECT state FROM wan_jobs WHERE id=?").get(job3.id).state, "completed");
  assert.deepEqual(balances(), [425, 0]);
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE ref=? AND kind='settle'").get(job3.id).n, 1);
});
test("history lists legacy happywan and xpivot jobs side by side", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  const hw = await order(env, "a", key + "hist1", input, 75);
  db.exec(`UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE id='${hw.id}'`);
  const xp = await order(env, "a", key + "hist2", input, 75, { provider: "xpivot", priceModel: "xpivot-seedance" });
  const history = await import("../src/app/api/history/route.ts");
  const res = await history.GET({ headers: new Headers({ user: "a" }) });
  const items = (await res.json()).items;
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId[hw.id].model, "happywan480");
  assert.equal(byId[xp.id].model, "xpivot-seedance-480");
  assert.equal(byId[xp.id].mode, "XuanShu");
});

test("xpivot real adapter: create/query/failure/download host validation (stubbed fetch)", async (t) => {
  setup(t);
  process.env.XPIVOT_ENABLED = "true";
  process.env.XPIVOT_ADMISSION = "open";
  process.env.XPIVOT_API_KEY = "fixture-key";
  const seen = [];
  let queryBody = { status: "processing" };
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    seen.push([String(url), opts]);
    if (opts.method === "POST") return Response.json({ task_id: "task-1", status: "queued" });
    if (String(url).includes("/video/generations/")) return Response.json(queryBody);
    return new Response(new Uint8Array([0,0,0,0,102,116,121,112,105,115,111,109]),
      { headers: { "content-type": "video/mp4", "content-length": "12" } });
  });
  for (const [priceModel, upstream] of [["xpivot-seedance-mini","seedance2.0-mini-sx-480p"],["xpivot-seedance","seedance2.0-sx-480p"]]) {
    const id = await xpivot.realXpivotAdapter.submit({ ...input, priceModel });
    assert.equal(id, "task-1");
    const [url, opts] = seen.at(-1);
    assert.equal(url, "https://www.xpivot.top/v1/video/generations");
    assert.equal(opts.headers.Authorization, "Bearer fixture-key");
    const body = JSON.parse(opts.body);
    assert.deepEqual(body, { model: upstream, prompt: "test", url: "data:image/png;base64,AA==", image: "data:image/png;base64,AA==", duration: 5, aspect_ratio: "9:16" });
  }
  await xpivot.realXpivotAdapter.submit({ ...input, priceModel: "xpivot-seedance", audioUrl: "https://www.xpivot.top/a.mp3" });
  assert.equal(JSON.parse(seen.at(-1)[1].body).audio_url, "https://www.xpivot.top/a.mp3");
  assert.deepEqual(await xpivot.realXpivotAdapter.query("task-1"), { status: "processing" });
  queryBody = { status: "completed", result_url: "https://www.xpivot.top/v.mp4" };
  assert.deepEqual(await xpivot.realXpivotAdapter.query("task-1"),
    { status: "completed", videoUrl: "https://www.xpivot.top/v.mp4" });
  queryBody = { status: "succeeded", data: [{ url: "https://xpivot.top/w.mp4" }] };
  assert.equal((await xpivot.realXpivotAdapter.query("task-1")).videoUrl, "https://xpivot.top/w.mp4");
  queryBody = { status: "failed" };
  assert.deepEqual(await xpivot.realXpivotAdapter.query("task-1"), { status: "failed" });
  queryBody = { status: "completed", result_url: "http://127.0.0.1/v.mp4" };
  await assert.rejects(xpivot.realXpivotAdapter.query("task-1"), /host/);
  await assert.rejects(xpivot.realXpivotAdapter.download("https://localhost/v.mp4"), /host/);
  // Default allowlist is only xpivot.top hosts: broad CDNs rejected.
  await assert.rejects(xpivot.realXpivotAdapter.download("https://cdn.example.com/v.mp4"), /host/);
  await assert.rejects(xpivot.realXpivotAdapter.download("https://bucket.oss-cn-hangzhou.aliyuncs.com/v.mp4"), /host/);
  process.env.XPIVOT_DOWNLOAD_HOSTS = "allowed.example.com";
  await assert.rejects(xpivot.realXpivotAdapter.download("https://www.xpivot.top/v.mp4"), /host/);
  const allowed = await xpivot.realXpivotAdapter.download("https://allowed.example.com/v.mp4");
  assert.equal(allowed.length, 12);
  delete process.env.XPIVOT_DOWNLOAD_HOSTS;
  const bytes = await xpivot.realXpivotAdapter.download("https://www.xpivot.top/v.mp4");
  assert.equal(bytes.length, 12);
  // S-1 P0 domain allowlist: base URL must be the exact official endpoint.
  assert.equal(xpivot.xpivotBaseUrl(), "https://www.xpivot.top/v1");
  for (const bad of ["https://evil.example.com/v1", "https://www.xpivot.top:8443/v1",
    "https://www.xpivot.top/v1/extra", "https://www.xpivot.top/v1?x=1",
    "https://user:pass@www.xpivot.top/v1", "http://www.xpivot.top/v1",
    "https://sub.xpivot.top/v1"]) {
    process.env.XPIVOT_BASE_URL = bad;
    assert.equal(xpivot.xpivotBaseUrl(), null, bad);
    assert.equal(xpivot.xpivotTransportEnabled(), false, bad);
  }
  process.env.XPIVOT_BASE_URL = "https://xpivot.top/v1/";
  assert.equal(xpivot.xpivotBaseUrl(), "https://xpivot.top/v1");
  delete process.env.XPIVOT_BASE_URL;
  // Non-standard download port and malformed allowlist entries rejected.
  await assert.rejects(xpivot.realXpivotAdapter.download("https://www.xpivot.top:8443/v.mp4"), /host/);
  for (const badHosts of ["*.example.com", "https://allowed.example.com",
    "allowed.example.com:8443", "allowed.example.com/path", "127.0.0.1"]) {
    process.env.XPIVOT_DOWNLOAD_HOSTS = badHosts;
    await assert.rejects(
      xpivot.realXpivotAdapter.download("https://allowed.example.com/v.mp4"), /host/, badHosts);
  }
  delete process.env.XPIVOT_DOWNLOAD_HOSTS;
  // Both public models route at 75 credits.
  assert.equal(routeModel("xpivot-seedance-mini-480").priceModel, "xpivot-seedance-mini");
  assert.equal(routeModel("xpivot-seedance-mini-480").credits, 75);
});

test("frontend generateMode: xpivot sends xpivot, wan real, else demo", async () => {
  const { generateMode } = await import("../src/lib/models.ts");
  assert.equal(generateMode("xpivot", true), "xpivot");
  assert.equal(generateMode("xpivot", false), "demo");
  assert.equal(generateMode("wan", true), "real");
  assert.equal(generateMode("wan", false), "demo");
  assert.equal(generateMode("seedance", true), "demo");
  assert.equal(generateMode("kling", false), "demo");
});

test("provider task id unique per provider, not globally", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  const hw = await order(env, "a", key + "uniq1", input, 75);
  db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='${hw.id}';
    UPDATE wan_jobs SET state='polling',provider_id='same-id' WHERE id='${hw.id}';
    UPDATE wan_jobs SET state='failed',reason='provider_failed' WHERE id='${hw.id}'`);
  const xp = await order(env, "a", key + "uniq2", input, 75, { provider: "xpivot", priceModel: "xpivot-seedance" });
  // Same upstream id under a different provider is allowed.
  db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='${xp.id}';
    UPDATE wan_jobs SET state='polling',provider_id='same-id' WHERE id='${xp.id}'`);
  assert.equal(db.prepare("SELECT provider_id FROM wan_jobs WHERE id=?").get(xp.id).provider_id, "same-id");
  // Same provider + same id conflicts.
  db.exec(`UPDATE wan_jobs SET state='failed',reason='provider_failed' WHERE id='${xp.id}'`);
  const xp2 = await order(env, "a", key + "uniq3", input, 75, { provider: "xpivot", priceModel: "xpivot-seedance-mini" });
  db.exec(`UPDATE wan_jobs SET state='sending' WHERE id='${xp2.id}'`);
  assert.throws(
    () => db.exec(`UPDATE wan_jobs SET state='polling',provider_id='same-id' WHERE id='${xp2.id}'`),
    /UNIQUE|unique/,
  );
});

test("0013 seeds: xpivot prices/provider/enabled corrected, disabled excluded from quotes", async (t) => {
  const { db, env } = setup(t);
  const { paidSchema, paidSchemaReady, deliveryReady, modelAdmissionReady } =
    await import("../src/lib/paid-env.ts");
  assert.equal(await paidSchema(env.DB), true);
  assert.equal(await paidSchemaReady(env.DB), true);
  assert.equal(await deliveryReady(env.DB), true);
  assert.equal(await modelAdmissionReady(env.DB, "xpivot", "xpivot-seedance-mini", "480P"), true);
  assert.equal(await modelAdmissionReady(env.DB, "xpivot", "xpivot-seedance", "480P"), true);
  const rows = db.prepare(
    "SELECT model,credits,input_rate_fen,output_rate_fen,provider,enabled FROM model_prices WHERE model LIKE 'xpivot%' ORDER BY model",
  ).all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { model: "xpivot-seedance", credits: 75, input_rate_fen: 12, output_rate_fen: 12, provider: "xpivot", enabled: 1 },
    { model: "xpivot-seedance-mini", credits: 75, input_rate_fen: 6, output_rate_fen: 6, provider: "xpivot", enabled: 1 },
    { model: "xpivot-seedance25-1080", credits: 126, input_rate_fen: 1, output_rate_fen: 140, provider: "xpivot", enabled: 0 },
    { model: "xpivot-seedance25-2k", credits: 144, input_rate_fen: 1, output_rate_fen: 160, provider: "xpivot", enabled: 0 },
    { model: "xpivot-seedance25-480", credits: 450, input_rate_fen: 1, output_rate_fen: 375, provider: "xpivot", enabled: 0 },
    { model: "xpivot-seedance25-4k", credits: 180, input_rate_fen: 1, output_rate_fen: 200, provider: "xpivot", enabled: 0 },
    { model: "xpivot-seedance25-720", credits: 90, input_rate_fen: 1, output_rate_fen: 100, provider: "xpivot", enabled: 0 },
  ]);
  db.exec("UPDATE model_prices SET enabled=0 WHERE model='xpivot-seedance-mini'");
  // E-5 split: disabling one model blocks only its own new orders;
  // schema, historical delivery and the other model stay ready.
  assert.equal(await paidSchema(env.DB), true);
  assert.equal(await deliveryReady(env.DB), true);
  assert.equal(await modelAdmissionReady(env.DB, "xpivot", "xpivot-seedance-mini", "480P"), false);
  assert.equal(await modelAdmissionReady(env.DB, "xpivot", "xpivot-seedance", "480P"), true);
  assert.equal(db.prepare("SELECT count(*) n FROM wan_quotes WHERE model='xpivot-seedance-mini'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM wan_quotes WHERE model='xpivot-seedance'").get().n, 1);
  db.exec("UPDATE model_prices SET enabled=0 WHERE provider='xpivot'");
  assert.equal(await deliveryReady(env.DB), true);
  assert.equal(await modelAdmissionReady(env.DB, "xpivot", "xpivot-seedance", "480P"), false);
});

// --- GPT final review P0 ---
test("admission closed: in-flight xpivot settles, queued never submits", async (t) => {
  const { env, db, balances, due } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  const res = await generate({ model: "xpivot-seedance-480", mode: "real" });
  const { id } = await res.json();
  await processJob(env, id); // submitted -> polling
  assert.equal(db.prepare("SELECT state FROM wan_jobs WHERE id=?").get(id).state, "polling");
  // Close admission + drop mock, keep transport armed: query/download allowed.
  delete process.env.XPIVOT_MOCK;
  process.env.XPIVOT_ENABLED = "true";
  process.env.XPIVOT_ADMISSION = "closed";
  process.env.XPIVOT_API_KEY = "fixture";
  assert.equal(xpivot.xpivotRealEnabled(), false);
  assert.equal(xpivot.xpivotTransportEnabled(), true);
  await assert.rejects(xpivot.realXpivotAdapter.submit({ ...input }), /disabled/);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).endsWith(".mp4")
    ? new Response(new TextEncoder().encode("0000ftypisom"), { headers: { "content-type": "video/mp4", "content-length": "12" } })
    : Response.json({ status: "completed", result_url: "https://www.xpivot.top/v.mp4" });
  t.after(() => { globalThis.fetch = origFetch; });
  due();
  await processJob(env, id);
  assert.equal(db.prepare("SELECT state FROM wan_jobs WHERE id=?").get(id).state, "completed");
  assert.deepEqual(balances(), [425, 0]);
  // Queued (never submitted) with admission closed: rejected + refunded.
  process.env.XPIVOT_MOCK = "1";
  const q = await order(env, "a", key + "adm1", input, 75, { provider: "xpivot", priceModel: "xpivot-seedance" });
  delete process.env.XPIVOT_MOCK;
  await processJob(env, q.id);
  assert.equal(db.prepare("SELECT state FROM wan_jobs WHERE id=?").get(q.id).state, "failed");
  assert.deepEqual(balances(), [425, 0]);
});
test("idempotency key reuse across models/providers conflicts without second freeze", async (t) => {
  const { env, db, balances } = setup(t);
  process.env.XPIVOT_MOCK = "1";
  const first = await order(env, "a", key + "idem1", input, 75, { provider: "xpivot", priceModel: "xpivot-seedance" });
  assert.ok(first.id.startsWith("xp-"));
  await assert.rejects(
    order(env, "a", key + "idem1", input, 75, { provider: "xpivot", priceModel: "xpivot-seedance-mini" }),
    /conflict/);
  await assert.rejects(order(env, "a", key + "idem1", input, 75), /conflict/);
  // Same key + same model + same input replays the same job.
  const replay = await order(env, "a", key + "idem1", input, 75, { provider: "xpivot", priceModel: "xpivot-seedance" });
  assert.equal(replay.id, first.id);
  assert.equal(db.prepare("SELECT count(*) n FROM wan_jobs").get().n, 1);
  assert.deepEqual(balances(), [425, 75]);
});
test("paid access: internal default, empty allowlist denies, public explicit", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_MOCK = "1";
  const { paidAccessAllowed } = await import("../src/lib/paid-access.ts");
  const user = { id: "a", email: "a@example.com", emailVerified: true };
  delete process.env.PAID_ACCESS;
  assert.equal(paidAccessAllowed(user), false); // empty allowlist
  process.env.PAID_INTERNAL_EMAILS = "other@example.com";
  assert.equal(paidAccessAllowed(user), false);
  const denied = await generate({ model: "xpivot-seedance-480", mode: "real" });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "INTERNAL_ONLY");
  process.env.PAID_INTERNAL_EMAILS = "A@Example.com";
  assert.equal(paidAccessAllowed(user), true);
  assert.equal(paidAccessAllowed({ ...user, emailVerified: false }), false);
  delete process.env.PAID_INTERNAL_EMAILS;
  process.env.PAID_ACCESS = "public";
  assert.equal(paidAccessAllowed(user), true);
  assert.equal(paidAccessAllowed({ ...user, emailVerified: false }), false);
  assert.equal(db.prepare("SELECT count(*) n FROM wan_jobs").get().n, 0);
  assert.deepEqual(balances(), [500, 0]);
});

test("orphan sweep also cleans xp- inputs and expired xp- videos", async (t) => {
  const { env, files } = setup(t);
  const oldJson = "xp-" + crypto.randomUUID() + ".json";
  const freshJson = "xp-" + crypto.randomUUID() + ".json";
  const orphanMp4 = "xp-" + crypto.randomUUID() + ".mp4";
  for (const k of [oldJson, freshJson, orphanMp4]) files.set(k, "unused");
  env.VIDEOS.list = async () => ({
    objects: [...files.keys()].map((key) => ({
      key, uploaded: key === freshJson ? new Date() : new Date(0),
    })),
    truncated: false,
  });
  await cleanExpired(env);
  assert.ok(!files.has(oldJson) && files.has(freshJson));
  assert.ok(files.has(orphanMp4)); // no DB row: never infer orphanhood for videos
});

test("B2 storage: SigV4 signed put/get/list/delete + quota guard", async () => {
  const { b2Config, b2Storage, storageQuotaOk } = await import("../src/lib/storage.ts");
  assert.equal(b2Config({}), null);
  const cfg = b2Config({
    B2_ENDPOINT: "https://s3.us-west-004.backblazeb2.com",
    B2_BUCKET: "keylife-videos", B2_KEY_ID: "kid", B2_APPLICATION_KEY: "secret",
  });
  assert.equal(cfg.region, "us-west-004");
  const calls = [];
  const store = b2Storage(cfg, async (url, opts) => {
    calls.push([opts.method, String(url), opts.headers.authorization]);
    if (opts.method === "GET" && String(url).includes("list-type=2"))
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>
        <Contents><Key>xp-a.mp4</Key><LastModified>2026-12-25T00:00:00.000Z</LastModified><Size>9500000000</Size></Contents>
        </ListBucketResult>`);
    if (opts.method === "GET") return new Response("hello");
    return new Response(null, { status: opts.method === "DELETE" ? 204 : 200 });
  });
  await store.put("xp-a.json", "{}");
  assert.equal(await (await store.get("xp-a.json")).text(), "hello");
  await store.delete("xp-a.json");
  assert.ok(calls.every((c) => c[2].startsWith("AWS4-HMAC-SHA256 Credential=kid/")));
  assert.ok(calls[0][1].endsWith("/keylife-videos/xp-a.json"));
  // 9.5GB listed >= 8GB soft limit: new orders refused, credits untouched.
  assert.equal(await storageQuotaOk(store), false);
  assert.equal(await storageQuotaOk(null), true);
  assert.equal(await storageQuotaOk({ list: async () => { throw Error("down"); } }), false);
});

test("E-5.3 /api/mode per-model availability and effective price", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  process.env.XPIVOT_ENABLED = "true";
  process.env.XPIVOT_ADMISSION = "open";
  process.env.XPIVOT_API_KEY = "test-only";
  const catalog = async () =>
    (await (await modeGET(new Request("https://localhost/api/mode"))).json());
  const byId = (c, id) => c.videoModels.find((m) => m.id === id);
  let c = await catalog();
  assert.equal(byId(c, "v-seedance-mini-480").enabled, true);
  assert.equal(byId(c, "v-seedance-480").enabled, true);
  assert.equal(byId(c, "v-seedance-480").credits5s, 75);
  assert.equal(c.providers, undefined);
  // Mini off -> standard stays; price change is reflected (quote = freeze).
  db.exec("UPDATE model_prices SET enabled=0 WHERE model='xpivot-seedance-mini'");
  db.exec("UPDATE model_prices SET credits=80 WHERE model='xpivot-seedance'");
  c = await catalog();
  assert.equal(byId(c, "v-seedance-mini-480").enabled, false);
  assert.equal(byId(c, "v-seedance-480").enabled, true);
  assert.equal(byId(c, "v-seedance-480").credits5s, 80);
  assert.equal(c.providers, undefined);
  // Reverse, then both off -> provider hidden, delivery gate unaffected.
  db.exec("UPDATE model_prices SET enabled=1,credits=75 WHERE model='xpivot-seedance-mini'");
  db.exec("UPDATE model_prices SET enabled=0 WHERE model='xpivot-seedance'");
  c = await catalog();
  assert.equal(byId(c, "v-seedance-mini-480").enabled, true);
  assert.equal(byId(c, "v-seedance-480").enabled, false);
  db.exec("UPDATE model_prices SET enabled=0 WHERE provider='xpivot'");
  c = await catalog();
  assert.equal(c.providers, undefined);
  const { deliveryReady } = await import("../src/lib/paid-env.ts");
  assert.equal(await deliveryReady(env.DB), true);
});

// E-5.4A: top-level mode recognizes XuanShu; admin mirrors it in 4 states.
function xpivotOn() {
  process.env.XPIVOT_ENABLED = "true";
  process.env.XPIVOT_ADMISSION = "open";
  process.env.XPIVOT_API_KEY = "xpivot-secret-sentinel";
}
const modeJson = async () =>
  (await (await modeGET(new Request("https://localhost/api/mode"))).json());
// adminOverview queries some tables without bind(); widen the fixture.
function adminFixture(env) {
  const raw = env.DB.prepare;
  env.DB.prepare = (sql) => {
    const s = raw(sql);
    return { ...s, first: async () => s.bind().first(), all: async () => s.bind().all() };
  };
  globalThis.fixture = env;
}
test("E-5.4A mode: xpivot-only / wan-only / both / neither", async (t) => {
  const { env } = setup(t);
  globalThis.fixture = env;
  xpivotOn();
  process.env.WAN_ADMISSION = "closed";
  let c = await modeJson(); // 1: xpivot only
  assert.equal(c.mode, "multi");
  assert.match(c.label, /Seedance/);
  assert.equal(c.providers, undefined);
  assert.equal(c.providers, undefined);
  assert.ok(!JSON.stringify(c).includes("xpivot-secret-sentinel"));
  process.env.WAN_ADMISSION = "open";
  for (const k of ["XPIVOT_ENABLED", "XPIVOT_ADMISSION", "XPIVOT_API_KEY"])
    delete process.env[k];
  c = await modeJson(); // 2: HappyWan only
  assert.equal(c.mode, "multi");
  assert.equal(c.label, "HappyWan · 5 秒");
  xpivotOn();
  c = await modeJson(); // 3: both
  assert.equal(c.mode, "multi");
  assert.equal(c.label, "多模型可用");
  process.env.WAN_ADMISSION = "closed";
  for (const k of ["XPIVOT_ENABLED", "XPIVOT_ADMISSION", "XPIVOT_API_KEY"])
    delete process.env[k];
  c = await modeJson(); // 4: neither
  assert.equal(c.mode, "mock");
  assert.equal(c.label, "演示模式");
});
test("E-5.4A mode: paused provider does not claim top-level mode", async (t) => {
  const { env, db } = setup(t);
  globalThis.fixture = env;
  xpivotOn();
  process.env.WAN_ADMISSION = "closed";
  db.exec("UPDATE xpivot_health SET paused=1 WHERE id=1");
  let c = await modeJson(); // 5: xpivot paused, wan off -> mock
  assert.equal(c.mode, "mock");
  assert.equal(c.providers, undefined);
  db.exec("UPDATE xpivot_health SET paused=0 WHERE id=1");
  db.exec("UPDATE wan_health SET paused=1 WHERE id=1");
  process.env.WAN_ADMISSION = "open";
  c = await modeJson(); // 6: wan paused, xpivot on -> xpivot
  assert.equal(c.mode, "multi");
  assert.equal(c.providers, undefined);
});
test("E-5.4A admin: xpivot closed/internal/public/paused, no whitelist, no secret", async (t) => {
  const { env, db } = setup(t);
  adminFixture(env);
  process.env.WAN_ADMISSION = "closed";
  let o = await adminOverview(); // 7: closed
  assert.equal(o.xpivotStatus, "closed");
  assert.equal(o.xpivotStatusLabel, "关闭");
  assert.equal(o.mode, "mock");
  xpivotOn();
  delete process.env.PAID_ACCESS; // allowlist empty too: still internal
  o = await adminOverview(); // 8: internal testing
  assert.equal(o.xpivotStatus, "internal");
  assert.equal(o.xpivotStatusLabel, "内部测试");
  assert.equal(o.mode, "multi");
  assert.ok(o.providers);
  assert.ok(!JSON.stringify(o).includes("xpivot-secret-sentinel"));
  process.env.PAID_ACCESS = "public";
  o = await adminOverview(); // 9: public
  assert.equal(o.xpivotStatus, "public");
  assert.equal(o.xpivotStatusLabel, "公开");
  db.exec("UPDATE xpivot_health SET paused=1 WHERE id=1");
  o = await adminOverview(); // 10: paused
  assert.equal(o.xpivotStatus, "paused");
  assert.equal(o.xpivotStatusLabel, "暂停");
  assert.ok(o.providers);
  assert.equal(o.mode, "mock");
});
test("E-5.4A DB 0007: mode and admin degrade safely, no 500", async (t) => {
  setup(t); // env defaults; fixture replaced below
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const f of ["0001_init", "0002_auth", "0007_auth_security"])
    db.exec(readFileSync("migrations/" + f + ".sql", "utf8"));
  const env = {
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql);
        return {
          run: async () => stmt.run(),
          first: async () => stmt.get(),
          all: async () => ({ results: stmt.all() }),
          bind: (...args) => ({
            all: async () => ({ results: stmt.all(...args) }),
            first: async () => stmt.get(...args),
            run: async () => stmt.run(...args),
          }),
        };
      },
    },
    VIDEOS: { put: async () => {}, get: async () => null, delete: async () => {} },
    WAN_QUEUE: { send: async () => {} },
  };
  globalThis.fixture = env;
  xpivotOn(); // switches on but schema not migrated
  const res = await modeGET(new Request("https://localhost/api/mode"));
  assert.equal(res.status, 200); // 11: mode 200 mock on 0007
  const c = await res.json();
  assert.equal(c.mode, "mock");
  assert.equal(c.providers, undefined);
  const o = await adminOverview(); // 12: admin resolves, paused, upgrade pending
  assert.equal(o.mode, "mock");
  assert.equal(o.xpivotStatus, "paused");
  assert.equal(o.databaseUpgradePending, true);
  assert.ok(!JSON.stringify(o).includes("xpivot-secret-sentinel"));
});

test("08/09 one transient query failure retries GET by provider id, then resumes the real cadence",async t=>{
  const {env,db,balances,due,queue,calls,mock}=setup(t);
  const {id}=await order(env,"a",key,input);
  await processJob(env,id);
  due();
  globalThis.fetch.mock.mockImplementationOnce(async()=>{throw Error("transient timeout")});
  await processJob(env,id);
  assert.equal(row(db).state,"polling");
  assert.equal(queue.at(-1)[1].delaySeconds,15);
  assert.deepEqual(balances(),[425,75]);
  mock.state="RUNNING";
  for (const [age,seconds] of [[20,15],[301,20],[601,30]]) {
    const now=row(db).created+age;
    const clock=t.mock.method(Date,"now",()=>now*1000);
    due();
    await processJob(env,id);
    assert.equal(queue.at(-1)[1].delaySeconds,seconds);
    const wait=db.prepare("SELECT next_poll-unixepoch() s FROM wan_jobs").get().s;
    assert.ok(wait>=seconds-1 && wait<=seconds);
    clock.mock.restore();
  }
  mock.state="SUCCEEDED";
  due();
  await processJob(env,id);
  assert.equal(row(db).state,"completed");
  assert.equal(calls.filter(([,opts])=>opts.method==="POST").length,1);
  assert.deepEqual(balances(),[425,0]);
});

test("deleted AC routes absent, no paused routes before creating jobs or holds", async (t) => {
  const { env, db, balances } = setup(t);
  globalThis.fixture = env;
  const { EVA_REQUEST_MODELS } = await import("../src/lib/models.ts");
  const paused = EVA_REQUEST_MODELS.filter((m) => m.unavailable);
  assert.equal(paused.length, 0);
  for (const { id } of paused) {
    const response = await generate({ model: id });
    assert.equal(response.status, 503, id);
    assert.equal((await response.json()).code, "EVA_MODEL_PAUSED");
    assert.deepEqual(balances(), [500, 0]);
    assert.equal(db.prepare("SELECT count(*) n FROM wan_jobs").get().n, 0);
  }
});

test("A30 synthetic indexed user search", { skip: !process.env.ADMIN_PERF, timeout: 340000 }, async (t) => {
  const { db, query, env } = await userFixture(t);
  db.exec(`with recursive n(i) as (values(1) union all select i+1 from n where i<9999)
 insert into users(id,email,password_hash,salt,created_at) select printf('user-%05d',i),printf('m%05d@example.invalid',i),'','',datetime('now') from n;
 with recursive n(i) as (values(1) union all select i+1 from n where i<100000)
 insert into generation_tasks(id,user_id,prompt,duration,aspect,mode,status,created_at,updated_at)
 select i,printf('user-%05d',1+i%9999),'',5,'1:1','real','completed',datetime('now'),datetime('now') from n;analyze;`);
  const prepare = env.DB.prepare;
  let count = 0;
  env.DB.prepare = (sql) => ({
    bind(...args) {
      if (count++ < 3)
        console.log(
          db
            .prepare("explain query plan " + sql)
            .all(...args)
            .map((x) => x.detail),
        );
      return prepare(sql).bind(...args);
    },
  });
  for (let i = 0; i <= 5; i++) {
    if (i) await new Promise((r) => setTimeout(r, 60000));
    const start = performance.now(),
      page = await query(["search"]);
    assert.equal(page.items.length, 20);
    console.log(
      i,
      count,
      performance.now() - start,
      page.items.reduce((n, r) => n + r.generatedCount, 0),
    );
  }
});

const usersRoute = await import("../src/app/api/admin/users/[...path]/route.ts");
function usersRequest(cookie, path, body, extra = {}) {
  const method = body ? "POST" : "GET";
  const req = new Request("https://keylife.cyou/api/admin/users/" + path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      cookie,
      host: "keylife.cyou",
      origin: "https://hk.keylife.cyou",
      "content-type": "application/json",
      "x-keylife-admin": "write",
      ...extra,
    },
  });
  return usersRoute[method](req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
}
test("A01 A03 A04 A06 A07 API guard, modes, protocol and no-store", async (t) => {
  const { cookie, db, intent, balances } = await userFixture(t);
  const body = await intent("0.1");
  const call = (c, b = body) => adminRoute.POST(adminRequest(c, b.action, "", b));
  db.exec(
    "insert into sessions(token_hash,user_id,expires_at,created_at) values('ordinary','user','2099','')",
  );
  const { digest } = await import("../src/lib/admin-session.ts");
  db.prepare(
    "insert into sessions(token_hash,user_id,expires_at,created_at) values(?,'admin:console','2000','')",
  ).run(digest("b".repeat(64)));
  const invalid = [
    "",
    "i2v-session=ordinary",
    cookie.replace(/a{64}/, "b".repeat(64)),
    cookie.replace(/a{64}/, "c".repeat(64)),
  ];
  for (const c of invalid) {
    for (const path of [
      "overview",
      "search",
      target,
      ...["tasks", "ledger", "audit", "redemptions"].map((k) => target + "/" + k),
    ]) {
      const res = await usersRequest(c, path, path === "search" ? {} : undefined);
      assert.equal(res.status, 401);
      assert.match(res.headers.get("cache-control"), /no-store/);
    }
    for (const action of ["credits-adjust", "user-disable", "user-enable", "sessions-reset"])
      assert.equal((await call(c, { ...body, action })).status, 401);
  }
  for (const headers of [
    { origin: "" },
    { origin: "https://evil.invalid" },
    { host: "evil.invalid", origin: "https://evil.invalid" },
    { "sec-fetch-site": "cross-site" },
    { "x-keylife-admin": "" },
    { "content-type": "text/plain" },
  ])
    assert.equal((await usersRequest(cookie, "search", {}, headers)).status, 403);
  for (const b of [
    { limit: 51 },
    { limit: 0 },
    { from: "2026-02-29" },
    { actor: "admin" },
    { cursor: "bogus" },
    { sort: "__proto__" },
  ])
    assert.equal((await usersRequest(cookie, "search", b)).status, 400);
  assert.equal((await usersRequest(cookie, "search", { q: "测".repeat(6000) })).status, 413);
  for (const q of ["_%", "\\_", "' or 1=1", "<script>"])
    assert.deepEqual((await (await usersRequest(cookie, "search", { q })).json()).data.items, []);
  for (const m of ["off", "read", "write"]) {
    process.env.ADMIN_USERS_MODE = m;
    assert.equal((await usersRequest(cookie, "search", {})).status, m === "off" ? 404 : 200);
    for (const action of ["credits-adjust", "user-disable", "user-enable", "sessions-reset"]) {
      const result = await call(cookie, { ...body, action, actor: "fake" });
      assert.equal(result.status, m === "write" ? 400 : 403);
    }
  }
  assert.deepEqual(balances(), [500, 0]);
  assert.equal((await call(cookie)).status, 200);
  assert.deepEqual(balances(), [500.1, 0]);
});
test("A08 A09 A10 A11 exact, prefix, 125 tied rows, signed cursors and day crossing", async (t) => {
  const { db, query } = await userFixture(t);
  for (let i = 0; i < 124; i++)
    db.prepare(
      "insert into users(id,email,password_hash,salt,created_at,disabled,email_verified_at,last_seen_at) values(?,?,'','','2025-01-01',?,?,?)",
    ).run(
      crypto.randomUUID(),
      "m" + i + "@example.invalid",
      i % 2,
      i % 4 < 2 ? "yes" : null,
      i % 3 ? null : 1,
    );
  assert.equal((await query(["search"], { q: " ACCOUNT@Example.invalid " })).items[0].id, target);
  assert.equal((await query(["search"], { q: "m12", match: "emailPrefix" })).items.length, 5);
  assert.equal((await query(["search"], { verified: "no", enabled: "no", limit: 50 })).items.length, 31);
  for (const sort of ["createdAt", "credits", "lastSeenAt"])
    for (const dir of ["asc", "desc"])
      for (const limit of [20, 50]) {
        const ids = [];
        let cursor;
        do {
          const data = await query(["search"], { sort, dir, limit, ...(cursor ? { cursor } : {}) });
          ids.push(...data.items.map((r) => r.id));
          if (!cursor)
            await assert.rejects(query(["search"], { cursor: data.nextCursor, sort, dir, limit, q: "xx" }));
          cursor = data.nextCursor;
        } while (cursor);
        assert.equal(new Set(ids).size, 125);
        assert.equal(ids.length, 125);
      }
  const { touchActivity } = await import("../src/lib/activity.ts");
  const day = Math.floor(Date.now() / 86400000) * 86400 + 57600;
  const last = () => db.prepare("select last_seen_at from users where id=?").get(target).last_seen_at;
  await touchActivity(target, day - 10);
  await touchActivity(target, day - 1);
  assert.equal(last(), day - 10);
  await touchActivity(target, day);
  assert.equal(last(), day);
  await query([target]);
  assert.equal(last(), day);
});
test("A05 A12 A13 A14 A15 A16 isolated facts, privacy and partial settlement", async (t) => {
  const { db, query } = await userFixture(t);
  const day = Math.floor((Date.now() / 1000 + 28800) / 86400) * 86400 - 28800;
  const secret = "private@example.invalid?token=hidden";
  for (const [id, owner, mode, at, state] of [
    ["today", target, "real", day, "failed"],
    ["before", target, "real", day - 1, "failed"],
    ["mock", target, "mock", day, "failed"],
    ["guest", "guest:1", "real", day, "failed"],
  ])
    db.prepare(
      "insert into generation_tasks(id,user_id,mode,prompt,error,created_at,updated_at,status,duration,aspect) values(?,?,?,?,?,datetime(?,'unixepoch'),' ',?,1,'')",
    ).run(id, owner, mode, secret, secret, at, state);
  // Historical fixtures, separate from the live reserve/settlement tests.
  db.exec("drop trigger eva_calls_reserve");
  for (const [id, type, state] of [
    ["photo", "image", "succeeded"],
    ["orphan", "image", "held"],
    ["chat", "llm", "delivery_pending"],
    ["sound", "audio", "refund_pending"],
  ])
    db.prepare(
      "insert into eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,state,created_at) values(?,?,?,'eva-test',?,3,0,?,datetime('now'))",
    ).run(id, target, type, id, state);
  for (const [id, ref] of [
    ["legacy", null],
    ["mirror", "photo"],
    ["bad", "missing"],
  ])
    db.prepare(
      "insert into image_tasks(id,user_id,mode,eva_call_id,created_at,updated_at) values(?,?,'real',?,datetime('now'),datetime('now'))",
    ).run(id, target, ref);
  for (const [kind, amount] of [
    ["hold", 3],
    ["settle", 1.2],
    ["refund", 1.8],
  ])
    db.prepare("insert into credit_ledger(user_id,ref,kind,amount,reason) values(?,'photo',?,?,?)").run(
      target,
      kind,
      amount,
      secret,
    );
  const o = await query(["overview"]);
  assert.deepEqual(
    [o.totalUsers, o.newToday, o.activeToday, o.generatedToday, o.failedToday, o.frozenTotalT],
    [1, 1, 0, 6, 1, 0],
  );
  const profile = await query([target]);
  assert.equal(profile.generatedCount, 7);
  assert.equal(profile.failedCount, 2);
  const tasks = await query([target, "tasks"]);
  const photo = tasks.items.find((x) => x.displayId === "photo");
  assert.deepEqual([photo.heldT, photo.billedT, photo.refundedT], [30, 12, 18]);
  assert.equal(tasks.items.filter((x) => x.status === "review").length, 2);
  assert.equal(tasks.items.find((x) => x.displayId === "bad").failureLabel, "关联异常");
  assert.equal(tasks.items.length, 8);
  for (const k of ["tasks", "ledger", "redemptions", "audit"])
    assert.ok(!JSON.stringify(await query([target, k])).includes(secret));
  assert.equal((await query([target, "ledger"], { kind: "settle" })).items[0].availableDeltaT, 0);
});
test("A17 A19 A21 A22 A23 A24 A25 A26 A27 atomic writes, rollback, immutable receipts", async (t) => {
  const { db, intent, key, query, balances, env } = await userFixture(t);
  const write = (b) => adminAction(b, key);
  for (const v of [0, "0.01", "1e2", "-0", " 1", true, "01", "Infinity"])
    assert.equal((await write(await intent(v))).status, 422);
  for (const reason of [" ", "a".repeat(501), "a\nb"])
    assert.equal((await write({ ...(await intent("1")), reason })).status, 422);
  const one = await intent("-408.2"),
    other = await intent("-408.2");
  const replies = await Promise.all(Array.from({ length: 10 }, () => write(one)));
  assert.ok(replies.every((r) => r.ok));
  assert.equal(replies.filter((r) => !r.data.replayed).length, 1);
  for (const b of [
    other,
    { ...one, reason: "changed" },
    { ...one, delta: "408.2" },
    { ...one, userId: crypto.randomUUID() },
  ])
    assert.equal((await write(b)).status, 409);
  for (const n of ["-86.4", "-5.4"]) assert.ok((await write(await intent(n))).ok);
  assert.deepEqual(balances(), [0, 0]);
  assert.equal((await write(await intent("-0.1"))).status, 409);
  assert.equal((await write(one)).data.afterT, 918);
  for (const table of ["admin_audit", "admin_user_receipts"]) {
    assert.throws(() => db.exec("delete from " + table), /immutable/);
    assert.throws(() => db.exec("update " + table + " set request_id='oops'"), /immutable/);
  }
  db.prepare(
    "insert into sessions(token_hash,user_id,expires_at,created_at) values('A',?,'2099',''),('B','other','2099','')",
  ).run(target);
  for (const [i, a] of ["user-disable", "user-enable", "sessions-reset"].entries()) {
    const b = await intent(null, a);
    assert.ok((await write(b)).ok);
    assert.ok((await write(b)).data.replayed);
    assert.equal(db.prepare("select auth_version from users").get().auth_version, i + 2);
    assert.deepEqual(
      db
        .prepare("select token_hash from sessions where user_id!='admin:console'")
        .all()
        .map((r) => r.token_hash),
      ["B"],
    );
  }
  const b = await intent("0.1");
  for (const table of ["credit_ledger", "admin_audit", "admin_user_receipts"]) {
    db.exec("create trigger inject before insert on " + table + " begin select raise(abort,'fail');end");
    assert.equal((await write(b)).status, 503);
    assert.deepEqual(balances(), [0, 0]);
    assert.equal((await query([target, "audit"], { requestId: b.requestId })).items.length, 0);
    db.exec("drop trigger inject");
  }
  const batch = env.DB.batch;
  delete env.DB.batch;
  assert.equal((await write(b)).status, 503);
  env.DB.batch = batch;
  db.exec("drop trigger adjust");
  assert.equal((await write(b)).status, 503);
});

test("A31 0036 upgrade preserves history and balances, incomplete database refuses writes", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const files = readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort();
  const migrate = () => {
    for (const f of files) {
      if (db.prepare("select 1 from d1_migrations where name=?").get(f)) continue;
      db.exec(readFileSync("migrations/" + f, "utf8"));
      db.prepare("insert into d1_migrations(name) values(?)").run(f);
    }
  };
  db.exec("create table d1_migrations(name text primary key)");
  const latest = files.splice(36);
  assert.deepEqual(latest.slice(0, 2), ["0037_admin_users.sql", "0038_registration_codes.sql"]);
  migrate();
  db.exec(
    "insert into users(id,email,password_hash,salt,created_at) values('old','old@example.invalid','','','2025-01-01');insert into credit_ledger(user_id,ref,kind,amount,reason) values('old','seed','grant',91.8,'seed')",
  );
  const snapshot = () =>
    db
      .prepare(
        "select id,credits,frozen,ledger_available,ledger_frozen,(select count(*) from credit_ledger) n,(select count(*) from admin_audit) audits from credit_check",
      )
      .all();
  const before = snapshot();
  files.push(...latest);
  migrate();
  migrate();
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(db.prepare("pragma foreign_key_check").all(), []);
  assert.equal(db.prepare("select last_seen_at from users").get().last_seen_at, null);
  assert.equal(db.prepare("select count(*) n from d1_migrations").get().n, files.length);
  const fx = await userFixture(t);
  const body = await fx.intent("1");
  fx.db.exec("drop index users_activity_page;alter table users drop column last_seen_at");
  assert.equal((await adminAction(body, fx.key)).status, 503);
  assert.deepEqual(fx.balances(), [500, 0]);
});

test("A06 A10 A23 A25 scope, insertion barrier and concurrent freeze", async (t) => {
  const { query, db, intent, key, balances } = await userFixture(t);
  const other = crypto.randomUUID();
  const insert = (id) =>
    db
      .prepare("insert into users(id,email,password_hash,salt,created_at) values(?,?,'','','2025-01-01')")
      .run(id, id + "@example.invalid");
  insert(other);
  const first = await query(["search"], { limit: 1 });
  insert(crypto.randomUUID());
  const second = await query(["search"], { limit: 1, cursor: first.nextCursor });
  assert.equal(second.hasMore, false);
  assert.equal(second.items[0].id, other);
  assert.ok((await adminAction(await intent("-490"), key)).ok);
  const cursor = (await query([target, "ledger"], { limit: "1" })).nextCursor;
  await assert.rejects(query([other, "ledger"], { limit: "1", cursor }));
  assert.equal((await query([other, "ledger"], { ref: "initial" })).items.length, 0);
  const [a, b] = await Promise.all([intent("-8"), intent("-8")]);
  const pair = await Promise.all([adminAction(a, key), adminAction(b, key)]);
  assert.deepEqual(pair.map((x) => x.status).sort(), [200, 409]);
  const old = await intent("-1");
  db.prepare("update users set frozen=10,credits=2 where id=?").run(target);
  assert.equal((await adminAction(old, key)).status, 409);
  assert.equal((await adminAction(await intent("-2.1"), key)).code, "INSUFFICIENT_AVAILABLE");
  assert.deepEqual(balances(), [2, 10]);
});

test("A16 ordinary and bound redemptions exclude unused or void codes and expose only the tail", async (t) => {
  const { db, query } = await userFixture(t);
  for (const ref of ["ordinary", "bound", "unused", "void"])
    db.prepare(
      "insert into redemption_codes(id,code_hash,tail,credits,created_at,status) values(?,?,?,75,datetime('now'),?)",
    ).run(ref, "private-" + ref, "private-ABCD", ref === "void" ? "void" : "active");
  db.prepare(
    "insert into purchase_orders(id,user_id,package_id,amount_fen,credits,status,code_id,request_id,remark) values('example',?,'pack',1,75,'issued','bound','req','private-remark')",
  ).run(target);
  db.prepare(
    "update redemption_codes set bound_user_id=?,purchase_order_id='example' where id='bound'",
  ).run(target);
  db.prepare(
    "update redemption_codes set used_by=?,used_at=datetime('now') where id in ('ordinary','bound')",
  ).run(target);
  const { items } = await query([target, "redemptions"]);
  assert.equal(items.length, 2);
  assert.ok(items.every((r) => r.tail === "ABCD" && r.creditsT === 750 && r.reconciled));
  assert.equal(items.find((r) => r.source === "订单").orderStatus, "redeemed");
  assert.equal((await query([target, "ledger"], { kind: "redeem" })).items.length, 2);
  assert.ok(!JSON.stringify(items).includes("private-"));
  reconcile(db);
});
test("A15 legacy debit and full/partial refunds are not counted twice", async (t) => {
  const { db, query } = await userFixture(t);
  for (const id of ["old", "full"]) {
    db.prepare(
      "insert into image_tasks(id,user_id,mode,status,created_at,updated_at) values(?,?,'real','failed',datetime('now'),datetime('now'))",
    ).run(id, target);
  }
  for (const [ref, kind] of [
    ["old", "remove"],
    ["old-refund", "grant"],
    ["full", "hold"],
    ["full", "refund"],
  ])
    db.prepare("insert into credit_ledger(user_id,ref,kind,amount,reason) values(?,?,?,3,'legacy')").run(
      target,
      ref,
      kind,
    );
  const { items } = await query([target, "tasks"]);
  assert.equal(items.length, 2);
  assert.ok(items.every((x) => x.billedT === 0 && x.refundedT === 30));
});
test("A01 session expiry and logout prevent all reads and writes; rate counters are durable", async (t) => {
  const { db, cookie, intent } = await userFixture(t);
  const change = await intent(1);
  for (let i = 0; i < 60; i++) assert.equal((await usersRequest(cookie, target)).status, 200);
  const limited = await usersRequest(cookie, target);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  for (const action of ["logout", "expired"]) {
    if (action === "logout")
      assert.equal((await adminRoute.POST(adminRequest(cookie, "logout"))).status, 200);
    else {
      const { digest } = await import("../src/lib/admin-session.ts");
      db.prepare(
        "insert into sessions(token_hash,user_id,expires_at,created_at) values(?,'admin:console','2000','')",
      ).run(digest("a".repeat(64)));
    }
    for (const path of [
      "overview",
      "search",
      target,
      ...["tasks", "ledger", "audit", "redemptions"].map((k) => target + "/" + k),
    ])
      assert.equal((await usersRequest(cookie, path, path === "search" ? {} : undefined)).status, 401);
    for (const a of ["credits-adjust", "user-disable", "user-enable", "sessions-reset"])
      assert.equal(
        (await adminRoute.POST(adminRequest(cookie, a, "", { ...change, action: a }))).status,
        401,
      );
  }
});

test("A30 D1 row counts for 10k users and 100k jobs", async (t) => {
  const { db } = await userFixture(t);
  const { Miniflare, convertV4MiniflareOptions } = await import("miniflare");
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          modules: true,
          compatibilityDate: "2026-12-11",
          script: "export default {fetch(){return new Response('local')}}",
          d1Databases: ["DB"],
        },
      ],
    }),
  );
  t.after(() => mf.dispose());
  const d1 = await mf.getD1Database("DB");
  // Copy only the schema used by this read-only benchmark, no user rows.
  const ddl = db
    .prepare(
      "select sql from sqlite_master where type in ('table','index') and sql is not null and tbl_name in ('users','wan_jobs','eva_calls','image_tasks','generation_tasks') order by type desc",
    )
    .all();
  await d1.batch(ddl.map((r) => d1.prepare(r.sql)));
  await d1
    .prepare(
      `with recursive n(i) as (values(1) union all select i+1 from n where i<10000)
 insert into users(id,email,password_hash,salt,created_at) select printf('u%05d',i),printf('m%05d@example.invalid',i),'','',datetime('now') from n`,
    )
    .run();
  await d1
    .prepare(
      `with recursive n(i) as (values(1) union all select i+1 from n where i<100000)
 insert into generation_tasks(id,user_id,prompt,duration,aspect,mode,status,created_at,updated_at)
 select i,printf('u%05d',1+i%10000),'',5,'1:1','real','completed',datetime('now'),datetime('now') from n`,
    )
    .run();
  const reads = [];
  const adapter = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() {
              const r = await d1
                .prepare(sql)
                .bind(...args)
                .all();
              reads.push(r.meta.rows_read);
              return r;
            },
          };
        },
      };
    },
  };
  const { queryUsers } = await import("../src/lib/admin-user-read.ts");
  const page = await queryUsers(adapter, ["search"], {});
  console.log("A30 D1 rows_read", reads);
  assert.equal(page.items.length, 20);
  assert.equal(
    page.items.reduce((n, r) => n + r.generatedCount, 0),
    200,
  );
  assert.equal(reads.length, 3);
  assert.ok(reads.reduce((a, b) => a + b, 0) < 10000);
});
test("A05 private legacy and new projections, no-store errors and rejection of sensitive reasons", async (t) => {
  const { cookie, env, db, intent, key } = await userFixture(t);
  const prepare = env.DB.prepare;
  env.DB.prepare = (sql) => ({
    ...prepare(sql).bind(),
    bind: (...args) => ({
      ...prepare(sql).bind(...args),
      run: async () =>
        prepare(sql)
          .bind(...args)
          .run(),
    }),
  });
  const sensitive = "secret@example.invalid https://example.invalid/?token=veryprivate";
  db.prepare(
    "insert into generation_tasks(id,user_id,prompt,error,duration,aspect,mode,status,created_at,updated_at) values('sample',?,?,?,1,'1:1','mock','failed',datetime('now'),datetime('now'))",
  ).run(target, sensitive, sensitive);
  db.prepare(
    "insert into image_tasks(id,user_id,prompt,error,created_at,updated_at) values('image',?,'短文',?,datetime('now'),datetime('now'))",
  ).run(target, sensitive);
  db.prepare(
    "insert into purchase_orders(id,user_id,package_id,amount_fen,credits,request_id,remark) values('example',?,'pack',1,75,'req',?)",
  ).run(target, sensitive);
  db.prepare(
    "insert into credit_ledger(user_id,ref,kind,amount,reason) values(?,'legacy','grant',1,?)",
  ).run(target, sensitive);
  const old = await adminRoute.GET(adminRequest(cookie));
  assert.equal(old.status, 200);
  const value = await old.clone().json();
  assert.equal(value.tasks.length, 1);
  assert.equal(value.imageTasks.length, 1);
  assert.equal(value.purchaseOrders.length, 1);
  for (const res of [
    old,
    await usersRequest(cookie, target + "/tasks?includeDemo=true"),
    await usersRequest(cookie, target + "/ledger"),
    await usersRequest(cookie, target + "/audit"),
    await usersRequest(cookie, "search", {}),
    await usersRequest(cookie, "search", { q: "x" }),
  ]) {
    assert.match(res.headers.get("cache-control"), /no-store/);
    assert.equal(res.headers.get("cdn-cache-control"), "no-store");
    assert.doesNotMatch(
      await res.text(),
      /secret@example|veryprivate|短文|account@example|password_hash|token_hash|input_digest|result_json/,
    );
  }
  for (const reason of [sensitive, "bearer example", "token=veryprivate"])
    assert.equal((await adminAction({ ...(await intent(1)), reason }, key)).status, 422);
});

test("A12 A13 A14 day aggregate, wan paging, image mismatched owner", async (t) => {
  const { db, query } = await userFixture(t);
  const other = crypto.randomUUID();
  db.prepare(
    "insert into users(id,email,password_hash,salt,created_at,last_seen_at,disabled,frozen) values(?,'second@example.invalid','','','2020-01-01',unixepoch(),1,2.3)",
  ).run(other);
  // Import pre-existing history independently from the admission tests.
  db.exec("drop trigger reserve;drop trigger eva_calls_reserve");
  db.prepare(
    "insert into wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,reserved_cost_fen,price_version,state) values('wan',?,'one','hash','480P',5,1,1,1,'unknown')",
  ).run(target);
  db.prepare(
    "insert into eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,state,created_at) values('other',?,'image','eva-test','key',3,0,'failed_refunded',datetime('now'))",
  ).run(other);
  db.prepare(
    "insert into image_tasks(id,user_id,mode,eva_call_id,created_at,updated_at) values('mismatch',?,'real','other',datetime('now'),datetime('now'))",
  ).run(target);
  const o = await query(["overview"]);
  assert.deepEqual(
    [o.totalUsers, o.newToday, o.activeToday, o.generatedToday, o.failedToday, o.frozenTotalT],
    [2, 1, 1, 2, 1, 23],
  );
  const p = await query([target, "tasks"], { limit: "1" });
  const q = await query([target, "tasks"], { limit: "1", cursor: p.nextCursor });
  const all = [...p.items, ...q.items];
  assert.equal(all.length, 2);
  assert.equal(all.find((r) => r.business === "video").status, "review");
  assert.equal(all.find((r) => r.business === "image").failureLabel, "关联异常");
  assert.equal((await query([target])).generatedCount, 1);
  assert.equal((await query([other])).generatedCount, 1);
  assert.equal((await query([target, "tasks"], { business: "video", status: "review" })).items.length, 1);
});
test("A24 A26 two origins one intent, account audit failure restores sessions", async (t) => {
  const { db, cookie, intent, balances } = await userFixture(t);
  const change = await intent("0.1");
  const post = (host, body) =>
    adminRoute.POST(
      new Request("https://" + host + "/api/admin", {
        method: "POST",
        headers: {
          cookie,
          host,
          origin: "https://" + host,
          "content-type": "application/json",
          "x-keylife-admin": "write",
        },
        body: JSON.stringify(body),
      }),
    );
  const primary = "keylife.cyou",
    hk = "hk.keylife.cyou";
  assert.equal((await (await post(primary, change)).json()).data.replayed, false);
  assert.equal((await (await post(hk, change)).json()).data.replayed, true);
  assert.deepEqual(balances(), [500.1, 0]);
  assert.equal(db.prepare("select count(*) n from admin_user_receipts").get().n, 1);
  db.prepare(
    "insert into sessions(token_hash,user_id,expires_at,created_at) values('keep',?,'2099','')",
  ).run(target);
  db.exec(
    "create trigger fail_last before insert on admin_user_receipts begin select raise(abort,'fail'); end",
  );
  assert.equal((await post(hk, await intent(null, "user-disable"))).status, 503);
  assert.deepEqual(Object.values(db.prepare("select disabled,auth_version from users").get()), [0, 1]);
  assert.equal(db.prepare("select count(*) n from sessions where token_hash='keep'").get().n, 1);
});

test("A20 disable after dispatch keeps the original settlement and blocks new holds and redemption", async (t) => {
  const { env, db, due, balances, calls } = setup(t);
  const { id } = await order(env, "a", key, input);
  await processJob(env, id);
  assert.equal(row(db).state, "polling");
  db.prepare("insert into redemption_codes(id,code_hash,credits,created_at) values('disabled-code',?,75,'')").run(await digest("blocked"));
  db.exec("update users set disabled=1 where id='a'");
  await redeem(env.DB, "a", "blocked").catch(() => null);
  assert.equal(db.prepare("select used_by from redemption_codes where id='disabled-code'").get().used_by,null);
  due();
  await processJob(env,id);
  assert.equal(row(db).state,"completed");
  assert.deepEqual(balances(),[425,0]);
  await assert.rejects(order(env,"a",key+"2",input));
  assert.equal(calls.filter(([,opts])=>opts.method==="POST").length,1);
  assert.equal(db.prepare("select count(*) n from wan_jobs").get().n,1);
  reconcile(db);
});

test("registration code cooldown, failed delivery, rotation, attempts, expiry and concurrency", async t => {
  const {env, db} = setup(t);
  globalThis.fixture = env;
  const {registerUser, completeRegistration} = await import("../src/lib/auth.ts");
  const email = "fixture@qq.com";
  const send = async () => {
    db.exec("UPDATE registration_codes SET reserved_at=0,requests='[]'");
    assert.equal((await registerUser(email)).status, 202);
    return globalThis.mail.match(/\d{6}/)[0];
  };
  const finish = code => completeRegistration(email, "test-password", code);
  const original = await send();
  assert.equal((await registerUser(email)).status, 429);
  assert.equal(await completeRegistration("other@qq.com", "test-password", original), false);
  assert.equal(await finish("12345"), false);
  const current = await send();
  if (current !== original) assert.equal(await finish(original), false);
  for (let i=0; i<5; i++) assert.equal(await finish(current === "000000" ? "000001" : "000000"), false);
  assert.equal(await finish(current), false);
  const expired = await send();
  db.exec("UPDATE registration_codes SET expires_at=0");
  assert.equal(await finish(expired), false);
  const valid = await send();
  db.exec("UPDATE registration_codes SET reserved_at=0,requests='[]'");
  globalThis.failMail = true;
  try { assert.equal((await registerUser(email)).status, 503); }
  finally { globalThis.failMail = false; }
  assert.deepEqual((await Promise.all([finish(valid), finish(valid)])).sort(), [false,true]);
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 0);
});

test("legacy registration replaces only unverified credentials and invalidates the old session", async t => {
  const {env, db} = setup(t);
  globalThis.fixture = env;
  const auth = await import("../src/lib/auth.ts");
  const email = "legacy@example.invalid";
  db.prepare("INSERT INTO users(id,email,password_hash,salt,created_at) VALUES('legacy',?,'old','','')").run(email);
  const session = await auth.createSession("legacy");
  assert.ok(session);
  await auth.registerUser(email);
  const code = globalThis.mail.match(/\d{6}/)[0];
  assert.ok(await auth.completeRegistration(email, "new-password", code));
  const req = new Request("https://local.invalid", {headers:{cookie:auth.SESSION_COOKIE+"="+session}});
  assert.equal(await auth.getCurrentUser(req), null);
  db.exec("UPDATE registration_codes SET reserved_at=0,requests='[]'");
  globalThis.mail = "";
  assert.equal((await auth.registerUser(email)).status, 202);
  assert.equal(globalThis.mail, "");
  assert.equal(await auth.completeRegistration(email, "wrong-password", code), false);
  assert.equal((await auth.loginUser(email,"new-password","ip")).user.id, "legacy");
});

test("registration rolling quotas apply equally to new and verified addresses", async t => {
  const {env, db} = setup(t);
  globalThis.fixture = env;
  const {registerUser} = await import("../src/lib/auth.ts");
  db.exec("UPDATE users SET email='existing@qq.com' WHERE id='a'");
  for (const email of ["existing@qq.com","new@qq.com"]) {
    for (let i=0; i<3; i++) {
      assert.equal((await registerUser(email)).status,202);
      db.exec("UPDATE registration_codes SET reserved_at=0");
    }
    assert.equal((await registerUser(email)).status,429);
    const earlier = Date.now() - 7200000;
    db.prepare("UPDATE registration_codes SET requests=? WHERE email=?").run(JSON.stringify(Array(6).fill(earlier)),email);
    assert.equal((await registerUser(email)).status,429);
  }
});
