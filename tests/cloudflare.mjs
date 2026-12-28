// Offline only. All state created in a fresh temporary directory, no account or .env access.
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
const cfg = JSON.parse(readFileSync("wrangler.local.json", "utf8"));
const id = cfg.d1_databases[0].database_id;
assert.equal(id, "00000000-0000-4000-8000-000000000009");
const root = mkdtempSync(join(tmpdir(), "keylife-local-"));
const wrangler = () =>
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
    {
      env: { HOME: root, PATH: process.env.PATH, CI: "true", WRANGLER_SEND_METRICS: "false" },
      encoding: "utf8",
    },
  );
assert.match(wrangler(), /0028_eva_settlement.sql.*✅/);
assert.match(wrangler(), /No migrations to apply/);
console.log("Wrangler local D1 0001–0028, second apply empty");
const bundle = await build({
  entryPoints: ["worker.js"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "neutral",
  define: {
    "process.env.APP_ORIGIN": '"https://preview.example.invalid"',
    "process.env.NODE_ENV": '"test"',
    "process.env.DASHSCOPE_WORKSPACE_ID": '"ws-test"',
    "process.env.DASHSCOPE_REGION": '"cn-hongkong"',
    "process.env.DASHSCOPE_API_KEY": '"mock"',
    "process.env.WAN_ADMISSION": '"open"',
  },
  plugins: [
    {
      name: "local-test",
      setup(b) {
        b.onResolve({ filter: /\.open-next\/worker.js$/ }, () => ({ path: "stub", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          resolveDir: process.cwd(),
          contents: `
      import {order,redeem} from "./src/lib/paid";
      export default {async fetch(req,env){
        const p=await req.json();
        try {
          if(p.code) return Response.json(await redeem(env.DB,p.user,p.code));
          const job=await order(env,p.user,p.key,{resolution:"480P",duration:5,prompt:"fixture",imageMime:"image/png",imageBase64:"AA=="});
          return Response.json({id:job.id});
        }catch(e){return Response.json({error:e.message},{status:409});}
      }};`,
        }));
      },
    },
  ],
});
let posts = 0,
  polls = 0,
  copies = 0;
const mf = new Miniflare({
  ...convertV4MiniflareOptions({
    workers: [
      {
        modules: true,
        script: bundle.outputFiles[0].text,
        compatibilityDate: cfg.compatibility_date,
        compatibilityFlags: cfg.compatibility_flags,
        d1Databases: { DB: id },
        r2Buckets: ["VIDEOS"],
        queueProducers: { WAN_QUEUE: "local-only" },
        queueConsumers: { "local-only": { maxBatchSize: 1, maxBatchTimeout: 1 } },
        outboundService: async (req) => {
          const url = new URL(req.url);
          if (url.hostname === "video.invalid") {
            copies++;
            return new Response("0000ftypisom", {
              headers: { "content-type": "video/mp4", "content-length": "12" },
            });
          }
          assert.equal(url.hostname, "ws-test.cn-hongkong.maas.aliyuncs.com");
          if (req.method === "POST") {
            posts++;
            assert.equal(req.headers.get("X-DashScope-Async"), "enable");
            assert.equal((await req.json()).input.media[0].type, "first_frame");
            return Response.json({ output: { task_id: "local-remote", task_status: "PENDING" } });
          }
          polls++;
          return Response.json({
            output: {
              task_id: "local-remote",
              task_status: "SUCCEEDED",
              video_url: "https://video.invalid/out",
            },
          });
        },
      },
    ],
  }),
  cf: false,
  resourcePersistencePath: join(root, "v3"),
});
try {
  const db = await mf.getD1Database("DB"),
    r2 = await mf.getR2Bucket("VIDEOS");
  const run = (sql, ...args) =>
    db
      .prepare(sql)
      .bind(...args)
      .run();
  const first = (sql) => db.prepare(sql).first();
  const post = async (p) =>
    (
      await mf.dispatchFetch("https://local.invalid", { method: "POST", body: JSON.stringify(p) })
    ).json();
  for (const user of ["a", "b", "c"])
    await run(
      "INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at) VALUES(?,?,'','','','yes')",
      user,
      user,
    );
  const hash = Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode("local")),
  ).toString("hex");
  await run("INSERT INTO redemption_codes(id,code_hash,credits,created_at) VALUES('v',?,75,'')", hash);
  const race = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  await race(50, () => post({ user: "a", code: "local" }));
  assert.equal((await first("SELECT credits FROM users WHERE id='a'")).credits, 75);
  assert.equal((await first("SELECT count(*) n FROM credit_ledger WHERE kind='redeem'")).n, 1);
  console.log("D1 50 concurrent redemptions -> one credit of 75");
  const jobs = await race(20, () => post({ user: "a", key: "1234567890123456" }));
  assert.ok(jobs[0].id, JSON.stringify(jobs[0]));
  assert.equal(new Set(jobs.map((j) => j.id)).size, 1);
  const job = jobs[0].id;
  const queue = await mf.getQueueProducer("WAN_QUEUE");
  await Promise.all([queue.send(job), queue.send(job)]);
  for (let i = 0; i < 110; i++) {
    if (["completed", "unknown"].includes((await first("SELECT state FROM wan_jobs")).state)) break;
    await wait(250);
  }
  console.log({ posts, polls, copies }, await first("SELECT state,reason FROM wan_jobs"));
  assert.equal((await first("SELECT state FROM wan_jobs")).state, "completed");
  assert.deepEqual([posts, polls, copies], [1, 1, 1]);
  assert.equal(await (await r2.get(job + ".mp4")).text(), "0000ftypisom");
  assert.ok(await r2.head(job+".json"));
  assert.equal(
    (
      await first(
        "SELECT count(*) n FROM credit_check WHERE credits<>ledger_available OR frozen<>ledger_frozen",
      )
    ).n,
    0,
  );
  console.log(
    "Worker 20 submits, duplicate queue deliveries, 15s delayed poll, R2 MP4, settlement -> 1/1/1",
  );
  // Direct SQL to race terminal states in D1 without enqueuing more requests.
  for (const u of ["b", "c"])
    await run(
      "INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES(?,?,'grant',750,'fixture')",
      u,
      u,
    );
  const insert = `INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,input_rate_fen,output_rate_fen,estimated_input_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,overhead_bps,price_version)
 SELECT ?,?,?,'fp',resolution,duration,credits,input_rate_fen,output_rate_fen,estimated_input_seconds,estimated_model_cost_fen,estimated_cost_fen,estimated_cost_fen,overhead_bps,price_version FROM wan_quotes WHERE model='happywan' AND resolution='480P'`;
  assert.ok(await first("SELECT name FROM pragma_table_info('users') WHERE name='disabled'"));
  await run(
    "INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at) VALUES('hold','hold','','','','yes')",
  );
  await run(
    "INSERT INTO credit_ledger(user_id,ref,kind,amount,reason) VALUES('hold','start','grant',250,'fixture')",
  );
  // Preserve migrated prices. Fund three holds so the balance cannot mask a concurrency bug.
  assert.equal((await first("SELECT credits FROM wan_quotes WHERE model='happywan' AND resolution='480P' AND duration=5")).credits, 75);
  assert.equal((await first("SELECT credits FROM wan_quotes WHERE model='happywan' AND resolution='720P' AND duration=5")).credits, 150);
  await run(
    "CREATE TRIGGER reject_hold BEFORE INSERT ON credit_ledger WHEN NEW.kind='hold' BEGIN SELECT RAISE(ABORT,'fixture abort'); END",
  );
  await assert.rejects(run(insert, "rollback", "hold", "rollback"), /fixture abort/);
  assert.equal((await first("SELECT credits FROM users WHERE id='hold'")).credits, 250);
  assert.equal((await first("SELECT count(*) n FROM wan_jobs WHERE id='rollback'")).n, 0);
  await run("DROP TRIGGER reject_hold");
  const holds = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) => run(insert, "hold" + i, "hold", "h" + i)),
  );
  assert.equal(holds.filter((r) => r.status === "fulfilled").length, 1);
  for (const r of holds) if (r.status === "rejected") assert.match(r.reason.message, /concurrency/);
  assert.deepEqual(await first("SELECT credits,frozen FROM users WHERE id='hold'"), { credits: 175, frozen: 75 });
  await run("UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE state='queued'");
  assert.deepEqual(await first("SELECT credits,frozen FROM users WHERE id='hold'"), { credits: 250, frozen: 0 });
  console.log("D1 rollback, 10 concurrent holds of 75 on 250 -> one hold, nine concurrency errors, full refund");
  for (let i = 0; i < 5; i++) {
    await run(insert, "seed" + i, "b", "seed" + i);
    await run("UPDATE wan_jobs SET state='failed',reason='not_submitted' WHERE state='queued'");
  }
  const attempts = await Promise.allSettled(
    ["b", "c"].map((u) => run(insert, "race" + u, u, "race" + u)),
  );
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
  assert.equal((await first("SELECT sum(reserved_cost_fen) s FROM wan_jobs")).s, 2880);
  await run("UPDATE wan_jobs SET state='sending' WHERE state='queued'");
  await run("UPDATE wan_jobs SET state='polling' WHERE state='sending'");
  await run("UPDATE wan_jobs SET state='copying' WHERE state='polling'");
  await Promise.all([
    run("UPDATE wan_jobs SET state='completed' WHERE state='copying'"),
    run("UPDATE wan_jobs SET state='failed',manual_ref='admin',reason='review' WHERE state='copying'"),
  ]);
  assert.equal(
    (
      await first(
        "SELECT count(*) n FROM credit_ledger WHERE ref LIKE 'race%' AND kind IN ('refund','settle')",
      )
    ).n,
    1,
  );
  assert.equal(
    (
      await first(
        "SELECT count(*) n FROM credit_check WHERE credits<>ledger_available OR frozen<>ledger_frozen",
      )
    ).n,
    0,
  );
  console.log(
    "D1 budget race -> 2880/3000, settle/refund race -> 1 terminal entry, ledger discrepancies 0",
  );
} finally {
  await mf.dispose();
}
