import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error"].includes(name) ? name + ".ts" : name, ctx);
}});
const eva = await import("../src/lib/eva.ts");

// Official EVA interface (eveapis.com docs 2026-12-28): domain
// api.eveapis.com is right, path is POST /v1/videos (not
// /v1/video/generations), GET /v1/videos/{task_id}; fields
// prompt/seconds/resolution "720p"/aspect_ratio/first_frame_image,
// Seedance line-V aliases content[]/duration/ratio.
test("EVA submit/query use official /v1/videos path and fields", async () => {
  Object.assign(process.env, {
    EVA_ENABLED: "true", EVA_ADMISSION: "open", EVA_API_KEY: "test-key",
    EVA_BUDGET_FEN: "1000", EVA_MAX_REQUESTS: "10",
    EVA_REQUEST_ENABLED: "true", EVA_REQUEST_ADMISSION: "open",
    EVA_REQUEST_API_KEY: "test-key-2",
    EVA_REQUEST_BUDGET_FEN: "1000", EVA_REQUEST_MAX_REQUESTS: "10",
  });
  delete process.env.EVA_BASE_URL; delete process.env.EVA_MOCK;
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if ((init.method ?? "GET") === "POST") return Response.json({ task_id: "t-1" });
    return Response.json({ status: "processing" });
  };
  try {
    const id = await eva.evaAdapter.submit({
      modelId: "eva-muse-video-2", imageBase64: "AAAA", imageMime: "image/png",
      imageUrl: "https://keylife.cyou/api/frame/x?token=y",
      idempotencyKey: "job-1", prompt: "p", resolution: "720P",
      duration: 5, aspect: "9:16",
    });
    assert.equal(id, "t-1");
    assert.equal(calls[0].url, "https://api.eveapis.com/v1/videos");
    assert.equal(calls[0].init.headers["Idempotency-Key"], "job-1");
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.model, "muse-video-2");
    assert.equal(body.seconds, 5);
    assert.equal(body.duration, undefined);
    assert.equal(body.resolution, "720p");
    assert.equal(body.aspect_ratio, "9:16");
    assert.equal(body.ratio, undefined);
    assert.equal(body.first_frame_image, undefined);
    assert.equal(body.reference_images.length, 1);
    assert.equal(body.content, undefined);
    assert.equal(body.url, undefined);
    assert.equal(body.image, undefined);

    await eva.evaAdapter.query("t-1");
    assert.equal(calls[1].url, "https://api.eveapis.com/v1/videos/t-1");

    const reqModel = eva.EVA_REQUEST_CATALOG[0];
    await eva.evaRequestAdapter.submit({
      modelId: reqModel.id, imageBase64: "AAAA", imageMime: "image/jpeg",
      prompt: "p", resolution: Object.keys(reqModel.prices)[0],
      duration: reqModel.minDuration, aspect: "16:9",
    });
    assert.equal(calls[2].url, "https://api.eveapis.com/v1/videos");
    const reqBody = JSON.parse(calls[2].init.body);
    assert.match(reqBody.reference_images[0], /^data:image\/jpeg;base64,/);
    await eva.evaRequestAdapter.query("t-2");
    assert.equal(calls[3].url, "https://api.eveapis.com/v1/videos/t-2");
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ["EVA_ENABLED", "EVA_ADMISSION", "EVA_API_KEY", "EVA_BUDGET_FEN",
      "EVA_MAX_REQUESTS", "EVA_REQUEST_ENABLED", "EVA_REQUEST_ADMISSION",
      "EVA_REQUEST_API_KEY", "EVA_REQUEST_BUDGET_FEN", "EVA_REQUEST_MAX_REQUESTS"])
      delete process.env[k];
  }
});

// MiniMax H3 strictly validates parameters (2026-12-28 HTTP 400
// "Unsupported H3 parameters"): minimal official body only, single
// reference_images entry, no alias fields.
test("H3 body has no alias fields", () => {
  const body = eva.evaVideoBody({
    prompt: "p", imageBase64: "AAAA", imageMime: "image/jpeg",
    imageUrl: "https://keylife.cyou/api/frame/x",
    resolution: "720P", duration: 4, aspect: "9:16",
  }, "h3-reference");
  assert.deepEqual(Object.keys(body).sort(),
    ["aspect_ratio", "model", "prompt", "reference_images", "resolution", "seconds"]);
  assert.equal(body.reference_images.length, 1);
  assert.equal(body.seconds, 4);
  assert.equal(body.resolution, "720p");
});
