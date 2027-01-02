import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-llm-catalog", "./upstream-error", "./money"].includes(name) ? name + ".ts" : name, ctx);
}});
const llm = await import("../src/lib/eva-llm.ts");
const pub = fs.readFileSync(new URL("../src/lib/eva-public-catalog.ts", import.meta.url), "utf8");
const route = fs.readFileSync(new URL("../src/app/api/gen/image/route.ts", import.meta.url), "utf8");
const job = fs.readFileSync(new URL("../src/lib/eva-image-job.ts", import.meta.url), "utf8");
const mig = fs.readFileSync(new URL("../migrations/0041_image_catalog_7.sql", import.meta.url), "utf8");

const NEW = ["gpt-image-2-token", "gpt-image-2.6-sunburst-token", "mango-4",
  "mango-v3-pro", "midjourney-v7", "muse-image", "soul-2-standard"];

test("7 image models in catalogs, migration seeds, sale prices", () => {
  assert.equal(llm.EVA_IMAGE_CATALOG.length, 34);
  for (const up of NEW) {
    assert.ok(llm.evaImageModel(`eva-img-${up}`), up);
    assert.match(pub, new RegExp(`eva-img-${up.replaceAll(".", "\\.")}".*available:true`));
    assert.match(mig, new RegExp(`\\('eva-img-${up.replaceAll(".", "\\.")}','image',NULL,NULL,NULL,100,0,2000,0,1\\)`));
  }
  // Fixed tiers: cost x1.8, ceil 0.1.
  assert.equal(llm.evaImageQuoteCredits("eva-img-mango-4"), 0.6);
  assert.equal(llm.evaImageQuoteCredits("eva-img-mango-v3-pro"), 1.3);
  assert.equal(llm.evaImageQuoteCredits("eva-img-midjourney-v7"), 3.3);
  assert.equal(llm.evaImageQuoteCredits("eva-img-muse-image"), 0.8);
  assert.equal(llm.evaImageQuoteCredits("eva-img-soul-2-standard"), 0.2);
  // Token models freeze the cap, display the estimate.
  assert.equal(llm.evaImageQuoteCredits("eva-img-gpt-image-2-token"), 20);
  assert.equal(llm.evaImageQuoteCredits("eva-img-gpt-image-2.6-sunburst-token"), 40);
  const pubModels = llm.evaImagePublicModels();
  const tok = pubModels.find((m) => m.id === "eva-img-gpt-image-2-token");
  assert.equal(tok.creditsPerImage, 9.3);
  assert.equal(tok.holdCredits, 20);
  assert.match(tok.billingNote, /按实际Token结算.*冻结20积分封顶.*无用量数据时按预估结算/);
  const sun = pubModels.find((m) => m.id === "eva-img-gpt-image-2.6-sunburst-token");
  assert.equal(sun.creditsPerImage, 10.5);
  assert.equal(sun.holdCredits, 40);
});

test("image bodies for the 7", () => {
  assert.deepEqual(llm.evaImageBody("mango-4", "p", "16:9"),
    { model: "mango-4", prompt: "p", n: 1, resolution: "1k", aspect_ratio: "16:9" });
  assert.deepEqual(llm.evaImageBody("mango-v3-pro", "p", "9:16"),
    { model: "mango-v3-pro", prompt: "p", n: 1, resolution: "1k", aspect_ratio: "9:16" });
  assert.deepEqual(llm.evaImageBody("soul-2-standard", "p", "9:16"),
    { model: "soul-2-standard", prompt: "p", n: 1, resolution: "720p", aspect_ratio: "9:16" });
  assert.deepEqual(llm.evaImageBody("muse-image", "p", "3:2"),
    { model: "muse-image", prompt: "p", n: 1, ratio: "3:2" });
  assert.deepEqual(llm.evaImageBody("midjourney-v7", "p", "21:9"),
    { model: "midjourney-v7", prompt: "p", size: "21:9", resolution: "1K", n: 1 });
  assert.deepEqual(llm.evaImageBody("gpt-image-2-token", "p", "1:1"),
    { model: "gpt-image-2-token", prompt: "p", n: 1, size: "1024x1024" });
  assert.deepEqual(llm.evaImageBody("gpt-image-2.6-sunburst-token", "p", "16:9"),
    { model: "gpt-image-2.6-sunburst-token", prompt: "p", n: 1, size: "1365x768" });
});

test("aspect limits reject pre-hold in route", () => {
  assert.equal(llm.evaImageAspectSupported("eva-img-mango-4", "3:4"), false);
  assert.equal(llm.evaImageAspectSupported("eva-img-mango-v3-pro", "4:3"), false);
  assert.equal(llm.evaImageAspectSupported("eva-img-mango-4", "5:4"), true);
  assert.equal(llm.evaImageAspectSupported("eva-img-midjourney-v7", "4:5"), false);
  assert.equal(llm.evaImageAspectSupported("eva-img-midjourney-v7", "5:4"), false);
  assert.equal(llm.evaImageAspectSupported("eva-img-muse-image", "21:9"), false);
  assert.equal(llm.evaImageAspectSupported("eva-img-muse-image", "4:5"), false);
  assert.equal(llm.evaImageAspectSupported("eva-img-soul-2-standard", "4:5"), true);
  assert.match(route, /MODEL_ASPECT_UNSUPPORTED/);
  assert.match(route, /未扣积分/);
});

test("token billed credits from mock usage", () => {
  const gpt = "eva-img-gpt-image-2-token";
  // Official example: 46662 total tokens x 198 credits/1M = 9.239 -> 9.3
  assert.equal(llm.evaImageTokenBilledCredits(gpt, { total_tokens: 46662 }, 20), 9.3);
  assert.equal(llm.evaImageTokenBilledCredits(gpt, { input_tokens: 1000, output_tokens: 9000 }, 20), 2);
  assert.equal(llm.evaImageTokenBilledCredits(gpt, { prompt_tokens: 500, completion_tokens: 500 }, 20), 0.2);
  // Cap at hold, min 0.1, missing usage -> null (use displayed estimate).
  assert.equal(llm.evaImageTokenBilledCredits(gpt, { total_tokens: 500000 }, 20), 20);
  assert.equal(llm.evaImageTokenBilledCredits(gpt, { total_tokens: 10 }, 20), 0.1);
  assert.equal(llm.evaImageTokenBilledCredits(gpt, null, 20), null);
  assert.equal(llm.evaImageTokenBilledCredits(gpt, {}, 20), null);
  const sun = "eva-img-gpt-image-2.6-sunburst-token";
  // text 1000x270 + output 10000x1620 per 1M = 0.27 + 16.2 = 16.47 -> 16.5
  assert.equal(llm.evaImageTokenBilledCredits(sun,
    { input_tokens: 1000, output_tokens: 10000 }, 40), 16.5);
  // Split details: text 500, image 2000, cached 500, output 5000
  // = .135 + .864 + .135 + 8.1 = 9.234 -> 9.3
  assert.equal(llm.evaImageTokenBilledCredits(sun, {
    input_tokens: 3000, output_tokens: 5000,
    input_tokens_details: { text_tokens: 500, image_tokens: 2000, cached_tokens: 500 },
  }, 40), 9.3);
  assert.equal(llm.evaImageTokenBilledCredits(sun, { total_tokens: 99999 }, 40), null);
  assert.equal(llm.evaImageTokenBilledCredits(sun, null, 40), null);
  assert.equal(llm.evaImageTokenBilledCredits(gpt, { total_tokens: "46662" }, 20), 9.3);
  assert.equal(llm.evaImageTokenBilledCredits(sun, { input_tokens: 100 }, 40), null);
  // Job settles billed (partial release), records missing usage.
  assert.match(job, /billed_credits=\?/);
  assert.match(job, /eva_image_token_usage_missing/);
  assert.match(job, /usageMissing/);
});

test("MJ v7 + sunburst async via images/generations, usage returned", async () => {
  Object.assign(process.env, { EVA_IMAGE_ENABLED: "true", EVA_IMAGE_ADMISSION: "open",
    EVA_IMAGE_API_KEY: "test-key", EVA_IMAGE_BUDGET_FEN: "100", EVA_IMAGE_MAX_REQUESTS: "10" });
  const calls = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push([String(url), init.headers ?? {}, init.body ? JSON.parse(init.body) : null]);
    if ((init.method ?? "GET") === "POST") return Response.json({ id: "task-1", status: "processing" });
    return Response.json({ status: "completed",
      data: [{ url: "https://cdn.example.com/1.png" }, { url: "https://cdn.example.com/2.png" }],
      usage: { input_tokens: 1000, output_tokens: 10000 } });
  };
  try {
    const mj = await llm.evaImageGenerate("eva-img-midjourney-v7", "p", "16:9");
    assert.deepEqual(mj.images, ["https://cdn.example.com/1.png", "https://cdn.example.com/2.png"]);
    assert.equal(calls[0][0], "https://api.eveapis.com/v1/images/generations");
    assert.equal(calls[1][0], "https://api.eveapis.com/v1/images/generations/task-1");
    const sun = await llm.evaImageGenerate("eva-img-gpt-image-2.6-sunburst-token", "p", "1:1");
    assert.equal(sun.usage.output_tokens, 10000);
    assert.equal(calls[2][1]["X-EVA-Async"], "1");
    assert.equal(llm.evaImageTokenBilledCredits("eva-img-gpt-image-2.6-sunburst-token", sun.usage, 40), 16.5);
  } finally { globalThis.fetch = realFetch; }
});
