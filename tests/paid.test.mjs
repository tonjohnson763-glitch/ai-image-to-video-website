import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(name, ctx, next) {
    return next(name === "./bailian" ? name + ".ts" : name, ctx);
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
  process.env.DASHSCOPE_API_KEY = "mock";
  process.env.DASHSCOPE_WORKSPACE_ID = "ws-test";
  delete process.env.DASHSCOPE_REGION;
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of ["0001_init", "0002_auth", "0007_auth_security", "0008_credits"])
    db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  db.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a','','','','yes',500),('b','b','','','','yes',0)`);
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
          video_url: "https://example.aliyuncs.com/movie",
        },
      });
    return new Response("movie", { headers: { "Content-Type": "video/mp4" } });
  });
  const balances = () =>
    Object.values(db.prepare("SELECT credits,frozen FROM users WHERE id='a'").get());
  const due = () => db.exec("UPDATE wan_jobs SET next_poll=0 WHERE state='polling'");
  return { env, db, balances, files, calls, queue, mock, due };
}
test("one redemption, replay and immutable ledger", async (t) => {
  const { env, db, balances } = setup(t);
  db.prepare("INSERT INTO redemption_codes(id,code_hash,credits,created_at) VALUES('v',?,75,'')").run(
    await digest("voucher"),
  );
  await Promise.all([1, 2].map(() => redeem(env.DB, "a", "voucher")));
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
test("daily cap including failed jobs, server price", async (t) => {
  const { env, balances, mock, due } = setup(t);
  const high = { ...input, resolution: "720P", credits: 1, cost_fen: 1 };
  const { id } = await order(env, "a", key, high);
  await processJob(env, id);
  mock.state = "FAILED";
  due();
  await processJob(env, id);
  await order(env, "a", key + "2", high);
  await assert.rejects(order(env, "a", key + "3", high), /budget/);
  assert.deepEqual(balances(), [350, 150]);
});
test("duplicate submit, poll, R2 delivery and snapshot settlement", async (t) => {
  const { env, db, calls, balances, files, queue, mock, due } = setup(t);
  const [a, b] = await Promise.all([1, 2].map(() => order(env, "a", key, input)));
  assert.equal(a.id, b.id);
  await assert.rejects(order(env, "a", key, { ...input, prompt: "different" }), /conflict/);
  assert.deepEqual(balances(), [425, 75]);
  db.exec("UPDATE model_prices SET credits=999");
  const run = () => processJob(env, a.id);
  await Promise.all([run(), run()]);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0][0]).host, "ws-test.cn-hongkong.maas.aliyuncs.com");
  assert.deepEqual(JSON.parse(calls[0][1].body).parameters, { duration: 5, resolution: "480P" });
  assert.deepEqual(queue, [[a.id], [a.id, { delaySeconds: 15 }]]);
  mock.state = "RUNNING";
  due();
  await run();
  assert.deepEqual(balances(), [425, 75]);
  mock.state = "SUCCEEDED";
  due();
  await Promise.all([run(), run()]);
  await run();
  assert.equal(files.get(a.id + ".mp4"), "movie");
  assert.deepEqual(balances(), [425, 0]);
  assert.deepEqual(
    db
      .prepare("SELECT kind FROM credit_ledger ORDER BY id")
      .all()
      .map((x) => x.kind),
    ["hold", "settle"],
  );
  assert.equal(calls.length, 4);
});
for (const reason of ["timeout", "FAILED", "lost response", "queue failure"])
  test(reason + " refunds once", async (t) => {
    const { env, db, balances, mock, due } = setup(t);
    if (reason === "queue failure")
      env.WAN_QUEUE.send = async () => {
        throw Error();
      };
    const result = await order(env, "a", key, input).catch(() => null);
    if (reason === "lost response")
      globalThis.fetch.mock.mockImplementation(async () => {
        throw Error();
      });
    if (result) {
      await processJob(env, result.id);
      if (reason === "timeout") db.exec("UPDATE wan_jobs SET created=0");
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
  "@/lib/auth": `export const getCurrentUser=async req=>({id:req.headers.get("user")||"a",verified:!req.headers.has("unverified")});
    export const requireVerified=u=>u.verified?null:{status:403,error:"verify"}`,
  "@/lib/mail": "export const listMailJobs=()=>[], mailQueueStats=()=>null, retryPendingMail=()=>null",
  "@/lib/db": `export const getDb=async()=>globalThis.fixture.DB,getDatabaseKind=()=>"d1",listModerationLogs=()=>[], saveTaskToDb=async()=>{},saveModerationLog=async()=>{},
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
function generate(fields = {}, headers = {}) {
  const form = new FormData();
  form.set("image", new File(["frame"], "frame.png", { type: "image/png" }));
  for (const [k, v] of Object.entries({
    model: "happywan",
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
  assert.equal((await (await generate()).json()).mode, "mock");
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
  assert.equal(await (await read("a", "?download")).text(), "movie");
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
  const { code } = await adminAction({ action: "code-create", credits: 75 });
  await redeem(env.DB, "a", code);
  const adjust = { action: "credits-adjust", userId: "a", requestId: crypto.randomUUID(), delta: -100 };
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
  db.exec("UPDATE wan_jobs SET created=0");
  await processJob(env, id);
  assert.equal(calls.length, 0);
  assert.deepEqual(balances(), [500, 0]);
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
  assert.deepEqual(JSON.parse(calls[0][1].body).parameters, { duration: 5, resolution: "720P" });
  assert.deepEqual(balances(), [345, 155]);
});
