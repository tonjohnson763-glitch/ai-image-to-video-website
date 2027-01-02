import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve(name, ctx, next) {
  return next(["./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./models", "./upstream-error", "./money"].includes(name) ? name + ".ts" : name, ctx);
}});
const eva = await import("../src/lib/eva.ts");
const llm = await import("../src/lib/eva-llm.ts");
const input = { prompt: "p", imageBase64: "AAAA", imageMime: "image/png",
  imageUrl: "https://keylife.cyou/api/frame/x", resolution: "720P", duration: 5, aspect: "9:16" };

test("video line L uses reference_assets only", () => {
  const b = eva.evaVideoBody(input, "seedance-2-5-second-line-l");
  assert.equal(b.reference_images, undefined);
  assert.deepEqual(b.reference_assets, [{ media_type: "image", url: input.imageUrl, role: "reference" }]);
});
test("video lines S/J/V use first_frame_image only", () => {
  for (const up of ["seedance-2-5-second-line-s", "seedance-2-5-second-line-j", "seedance-2-6-flash-second-line-v"]) {
    const b = eva.evaVideoBody(input, up);
    assert.equal(b.reference_images, undefined, up);
    assert.equal(b.first_frame_image, input.imageUrl, up);
  }
});
test("image bodies per family", () => {
  assert.deepEqual(llm.evaImageBody("seedream-5.5", "p", "9:16"),
    { model: "seedream-5.5", prompt: "p", n: 1, resolution: "768x1365" });
  assert.deepEqual(llm.evaImageBody("gpt-image-2.6", "p", "16:9"),
    { model: "gpt-image-2.6", prompt: "p", n: 1, size: "1365x768" });
  assert.deepEqual(llm.evaImageBody("midjourney-v8.2-jm", "p", "9:16"),
    { model: "midjourney-v8.2-jm", prompt: "p", size: "9:16", resolution: "1K", n: 4 });
  assert.deepEqual(llm.evaImageBody("midjourney-v9", "p", "9:16"),
    { model: "midjourney-v9", prompt: "p", resolution: "1K", aspect_ratio: "9:16", n: 1 });
  assert.deepEqual(llm.evaImageBody("gemini-2.5-flash-image", "p", "9:16"),
    { model: "gemini-2.5-flash-image", prompt: "p", n: 1, aspect_ratio: "9:16" });
});
test("MJ async submit+poll, failure reason kept", async () => {
  Object.assign(process.env, { EVA_IMAGE_ENABLED: "true", EVA_IMAGE_ADMISSION: "open",
    EVA_IMAGE_API_KEY: "test-key", EVA_IMAGE_BUDGET_FEN: "1000", EVA_IMAGE_MAX_REQUESTS: "10" });
  const calls = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push(String(url));
    if ((init.method ?? "GET") === "POST") return Response.json({ id: "mj-1" });
    return Response.json({ status: "SUCCESS", data: [{ url: "https://cdn.example.com/a.png" }] });
  };
  try {
    const { images: imgs } = await llm.evaImageGenerate("eva-img-midjourney-v9", "p", "9:16");
    assert.deepEqual(imgs, ["https://cdn.example.com/a.png"]);
    assert.equal(calls[0], "https://api.eveapis.com/midjourney/tasks");
    assert.equal(calls[1], "https://api.eveapis.com/midjourney/tasks/mj-1");
  } finally { globalThis.fetch = realFetch; }
});

test("MJ v8.2-jm official channel: images async n=4 poll", async () => {
  Object.assign(process.env, { EVA_IMAGE_ENABLED: "true", EVA_IMAGE_ADMISSION: "open",
    EVA_IMAGE_API_KEY: "test-key", EVA_IMAGE_BUDGET_FEN: "100", EVA_IMAGE_MAX_REQUESTS: "10" });
  const calls = []; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push([String(url), init.body ? JSON.parse(init.body) : null]);
    if ((init.method ?? "GET") === "POST") return Response.json({ id: "jm-1", status: "processing" });
    return Response.json({ status: "completed", data: [{ url: "https://cdn.example.com/b.png" }] });
  };
  try {
    const { images: imgs } = await llm.evaImageGenerate("eva-img-midjourney-v8.2-jm", "p", "9:16");
    assert.deepEqual(imgs, ["https://cdn.example.com/b.png"]);
    assert.equal(calls[0][0], "https://api.eveapis.com/v1/images/generations");
    assert.deepEqual(calls[0][1], { model: "midjourney-v8.2-jm", prompt: "p", size: "9:16", resolution: "1K", n: 4 });
    assert.equal(calls[1][0], "https://api.eveapis.com/v1/images/generations/jm-1");
  } finally { globalThis.fetch = realFetch; }
});
