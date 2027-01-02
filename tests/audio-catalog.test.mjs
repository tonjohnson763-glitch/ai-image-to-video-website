import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { audioCatalog, audioOptions, audioModel } from "../src/lib/eva-audio-catalog.ts";
import { audioRequest, parseAudio, submitAudio, pollAudio } from "../src/lib/eva-audio-adapter.ts";
import { audioHold, settleAudio } from "../src/lib/audio-catalog.ts";
import { audioItem } from "../src/lib/audio-history.ts";

const model = audioModel;
const source = "https://example.org/test.mp3";
const fields = { prompt: "示例", source, speed: 1.25, start: 1, end: 2, fadeIn: 1, fadeOut: 1 };
test("27 additions plus Seed are selectable and each builds one allowlisted request", () => {
  const options = audioOptions();
  assert.equal(new Set(options.map(o => o.id)).size, 28);
  assert.equal(options.filter(o => o.unit === "次" && o.rate === 18).length, 8);
  assert.equal(options.filter(o => o.rate === 1.3).length, 3);
  assert.equal(options.filter(o => o.rate === 50.4).length, 7);
  assert.doesNotMatch(JSON.stringify(options), /eva-|protocol|upstream|api_key/i);
  for (const option of options) {
    const m = model(option.id);
    assert.equal(model(m.internal), m);
    const request = audioRequest(m, { ...fields, ...(m.input === "concat" && {source: "one", secondSource: "two"}), n: 99, rate: 0 }, 4);
    assert.equal(request.model, m.upstream);
    assert.ok(!("n" in request || "rate" in request));
  }
  assert.throws(() => audioRequest(model("suno-audio-crop"), { ...fields, end: 0 }, 4));
  assert.throws(() => audioRequest(model("sensevoice-small-int8"), { source: "file:///tmp/a" }, 4));
  assert.throws(() => audioRequest(model("suno-v6-concat"), { source: "one" }, 4));
});

test("unit prices, Unicode, rounding, minimum, actual usage and refund ceiling", () => {
  assert.equal(audioHold(model("byteplus-tts-2"), "😀".repeat(1000), 4), 2.2);
  assert.equal(audioHold(model("doubao-seed-tts-3.0"), "中".repeat(1000), 4), 3.6);
  assert.equal(audioHold(model("byteplus-tts-2"), "a", 4), 0.1);
  assert.equal(audioHold(model("indextts2-v1"), "a", 4), 0.9);
  assert.equal(settleAudio(model("indextts2-v1"), 5, 11), 1);
  assert.equal(settleAudio(model("mimo-v2.5-audio"), 5, 5), 0.2);
  const mini = model("minimax-music-v3.0-y");
  assert.equal(audioHold(mini, "a", 4), 36);
  assert.equal(settleAudio(mini, 36, 1, 10000), 1.8);
  assert.equal(settleAudio(mini, 36, 1, 900000), 36);
  assert.equal(settleAudio(mini, 36), null);
  assert.equal(audioHold(model("suno-v6-assets"), "", 4), 0);
  assert.equal(audioHold(model("suno-v6-concat"), "", 4), 7.2);
});

test("protocols use dedicated credentials and poll only with GET", async t => {
  process.env.EVA_AUDIO_API_KEY = "test-audio";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push([new URL(url).pathname, opts.method]);
    assert.equal(opts.headers.Authorization, "Bearer test-audio");
    return Response.json({ data: { task_id: "t" } });
  });
  for (const [name, path, poll] of [
    ["byteplus-tts-2", "/v1/audio/speech"],
    ["indextts2-v1", "/senjix/v1/tts", "/senjix/v1/jobs/t"],
    ["mimo-v2.5-audio", "/v1/audio/mimo"],
    ["suno_music-y", "/aimxapi/v1/audio/music/generations", "/aimxapi/v1/audio/music/tasks/t"],
    ["suno-v6-music", "/senjix/suno/v1/tasks", "/senjix/suno/v1/tasks/t"],
    ["suno-v6", "/music/generations", "/music/generations/t"],
    ["sensevoice-small-int8", "/senjix/v1/asr", "/senjix/v1/jobs/t"],
  ]) {
    const m = model(name);
    assert.equal((await submitAudio(m, audioRequest(m, fields, 5), "ref")).taskId, "t");
    assert.deepEqual(calls.pop(), [path, "POST"]);
    if (poll) {
      await pollAudio(m, "t");
      assert.deepEqual(calls.pop(), [poll, "GET"]);
    }
  }
});

test("tracks, transcript, nested usage, errors and safe historical playback", () => {
  const suno = model("suno-v6");
  const data = { result: { clips: [{ audio_url: source, id: "track-1" }, { audioUrl: source + "?2" }, { url: "javascript:void(0)" }] } };
  const parsed = parseAudio(suno, data);
  assert.equal(parsed.tracks.length, 2);
  assert.equal(parsed.tracks[0].clipId, "track-1");
  assert.equal(parseAudio(suno, { ...data, status: "failed" }).state, "failed");
  assert.equal(parseAudio(suno, { ...data, status: "processing" }).state, "processing");
  assert.equal(parseAudio(model("minimax-music-v3.0-y"), { ...data, usage: { total_tokens: "12345" } }).tokens, 12345);
  assert.equal(parseAudio(model("sensevoice-small-int8"), { result: { text: "测试" } }).transcript, "测试");
  const item = audioItem({ state: "succeeded", result_json: JSON.stringify(parsed) });
  assert.deepEqual(item.tracks, parsed.tracks);
});

// Run the actual route handlers against the complete SQLite schema. Stub
// only identity, bindings and HTTP. No credentials or live calls are needed.
const substitutes = {
  "next/server": "export const NextResponse=Response, NextRequest=Request",
  "@/lib/auth": "export const getCurrentUser=async()=>({id:'a'}), requireVerified=()=>null",
  "@/lib/paid-access": "export const paidAccessAllowed=()=>true",
  "@/lib/paid-env": "export const bindings=()=>globalThis.testEnv",
  "@/lib/activity": "export const touchActivity=async()=>{}",
  "@/lib/db": "export const saveModerationLog=async()=>{}",
};
registerHooks({resolve(name, ctx, next) {
  if (substitutes[name]) return {shortCircuit:true, url:"data:text/javascript," + encodeURIComponent(substitutes[name])};
  if (name.startsWith("@/lib/")) return {shortCircuit:true, url:new URL("../src/" + name.slice(2).replace(/\.ts$/, "") + ".ts", import.meta.url).href};
  return next(name, ctx);
}});
const { POST } = await import("../src/app/api/gen/audio/route.ts");
const { GET } = await import("../src/app/api/gen/audio/status/[id]/route.ts");
function setup(t, credits = 100) {
  process.env.EVA_AUDIO_API_KEY = "test-audio";
  process.env.EVA_AUDIO_ENABLED = "true";
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort())
    db.exec(readFileSync("migrations/" + file, "utf8"));
  db.prepare("INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits) VALUES('a','a@test.invalid','','','now','now',?)").run(credits);
  const ids = db.prepare("SELECT model_id FROM eva_test_limits WHERE business='audio' AND enabled=1").all();
  assert.deepEqual(ids.map(x => x.model_id).sort(), audioCatalog.map(m => m.internal).sort());
  globalThis.testEnv = {
    DB: { prepare: sql => ({ bind: (...args) => ({
      run: async () => db.prepare(sql).run(...args),
      first: async () => db.prepare(sql).get(...args),
    }) }) },
    VIDEOS: { put: async (key, data) => assert.ok(key.startsWith("audio/") && data.length) },
  };
  return db;
}
async function post(name, extra = {}) {
  const req = new Request("https://test.invalid", {method:"POST", headers:{"Idempotency-Key":"test-audio-123456789"}, body:JSON.stringify({...fields, model:name, ...extra})});
  return (await POST(req)).json();
}
async function get(id) {
  return (await GET(new Request("https://test.invalid"), {params:Promise.resolve({id})})).json();
}
const balance = db => Object.values(db.prepare("SELECT credits,frozen FROM users WHERE id='a'").get());
test("sync speech delivers private media and idempotent replay, no second hold", async t => {
  const db = setup(t);
  const mock = t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array([73,68,51]), {headers:{"content-type":"audio/mpeg"}}));
  const d = await post("byteplus-tts-2");
  assert.equal(d.status, "succeeded", JSON.stringify(d));
  assert.match(d.audioUrl, /^\/api\/gen\/audio\/media\//);
  assert.deepEqual(await post("byteplus-tts-2"), d);
  assert.equal((await post("byteplus-tts-2", { voice: "new" })).code, "idempotency_conflict");
  assert.deepEqual(balance(db), [99.9,0]);
  assert.equal(mock.mock.callCount(), 1);
});
test("MiniMax async hold is released exactly once on nested token usage", async t => {
  const db = setup(t);
  t.mock.method(globalThis, "fetch", async (_, init) => Response.json(init.method === "POST" ? {task_id:"x"} :
    {data:{result:{audio_url:source},usage:{total_tokens:10000}}}));
  const d = await post("minimax-music-v3.0-y");
  assert.deepEqual(balance(db), [64,36]);
  const [a,b] = await Promise.all([get(d.id),get(d.id)]);
  assert.deepEqual(a,b);
  assert.equal(a.credits,1.8);
  assert.deepEqual(balance(db), [98.2,0]);
  assert.equal(db.prepare("SELECT amount FROM credit_ledger WHERE kind='refund'").get().amount,34.2);
});
test("ASR job delivers transcript and settles actual seconds", async t => {
  const db = setup(t);
  t.mock.method(globalThis, "fetch", async (_, init) => Response.json(init.method === "POST" ? {job_id:"j"} :
    {status:"done",result:{text:"示例",duration:7.1}}));
  const d = await post("sensevoice-small-int8",{seconds:10});
  const end = await get(d.id);
  assert.equal(end.transcript,"示例");
  assert.deepEqual(balance(db),[99.7,0]);
});
test("free assets work at zero balance and never create a ledger entry", async t => {
  const db = setup(t,0);
  t.mock.method(globalThis, "fetch", async () => Response.json({ assets:[{url:source}] }));
  assert.equal((await post("suno-v6-assets")).status,"succeeded");
  assert.deepEqual(balance(db),[0,0]);
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger").get().n,0);
  assert.throws(() => db.exec("INSERT INTO eva_calls(id,user_id,business,model_id,idempotency_key,credits,reserved_cost_fen,state,held_credits) VALUES('bad','a','audio','eva-audio-suno-v6','bad',0,0,'held',0)"), /invalid hold/);
});
test("missing token usage releases hold without delivering or charging", async t => {
  const db = setup(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({audio_url:source}));
  assert.equal((await post("minimax-music-v3.0-y")).status,"failed");
  assert.deepEqual(balance(db),[100,0]);
});

test("Suno nested clips and named stem links survive history rendering", () => {
  const d = parseAudio(model("suno-v6-stems"), {
    data: { result: { stems: { vocals: source, drums: source + "?drums", invalid: "data:text/plain,no" } } },
  });
  assert.deepEqual(d.tracks.map(t => t.title), ["vocals","drums"]);
  const clips = parseAudio(model("suno-v6"), {
    data: { response: { sunoData: [{audioUrl: source, title:"one"}, {audioUrl: source+"?2"}] } },
  });
  assert.equal(clips.tracks.length,2);
  assert.equal(parseAudio(model("suno-v6"), {id:"envelope", data:{task_id:"actual"}}).taskId,"actual");
  assert.equal(parseAudio(model("sensevoice-small-int8"), {result:{text:"a",duration_ms:1250}}).durationSec,1.25);
});

test("provider failure refunds once and never exposes upstream details", async t => {
  const db = setup(t);
  const calls = t.mock.method(globalThis, "fetch", async () => new Response("sensitive upstream detail", {status:400}));
  const d = await post("suno-v6-music");
  assert.equal(d.status,"failed");
  assert.deepEqual(await post("suno-v6-music"),d);
  assert.equal(calls.mock.callCount(),1);
  assert.doesNotMatch(JSON.stringify(d),/sensitive|test-audio/);
  assert.deepEqual(balance(db),[100,0]);
  assert.equal(db.prepare("SELECT count(*) n FROM credit_ledger WHERE kind='refund'").get().n,1);
});

test("balance, account changes and unknown models block submission before HTTP", async t => {
  const db = setup(t,1);
  const calls = t.mock.method(globalThis,"fetch",async () => Response.json({}));
  assert.equal((await post("suno-v6-music")).credits,27);
  assert.equal((await post("suno-v6-assets",{expectedUserId:"other"})).code,"ACCOUNT_CHANGED");
  assert.equal((await post("unknown")).error,"模型不存在");
  assert.equal(calls.mock.callCount(),0);
  assert.deepEqual(balance(db),[1,0]);
});
