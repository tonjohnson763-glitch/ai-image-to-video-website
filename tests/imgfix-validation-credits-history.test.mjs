import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const { validFrame, frameMime } = await import("../src/lib/frame.ts");
const { roundCredits, formatCredits } = await import("../src/lib/credits.ts");
const { default: sharp } = await import("sharp");

test("JPEG bytes named .png (1199x1312) pass by magic sniffing", async () => {
  // 2026-12-28 MiniMax retest: reference was JPEG data with .png name,
  // browser declared image/png and server rejected it.
  const jpeg = await sharp({
    create: { width: 1199, height: 1312, channels: 3, background: "white" },
  }).jpeg().toBuffer();
  const mislabeled = new File([jpeg], "1000007164_25_cjel.png", { type: "image/png" });
  assert.equal(await frameMime(mislabeled), "image/jpeg");
  assert.equal(await validFrame(mislabeled), true);

  const png = await sharp({
    create: { width: 1199, height: 1312, channels: 3, background: "white" },
  }).png().toBuffer();
  assert.equal(
    await frameMime(new File([png], "x.jpg", { type: "image/jpeg" })),
    "image/png",
  );
  // Garbage still rejected whatever the declared type.
  assert.equal(await frameMime(new File(["not an image at all........"], "x.png", { type: "image/png" })), null);
});

test("credits display at 0.1 granularity, no float tails", () => {
  assert.equal(formatCredits(89.30000000000001), "89.3");
  assert.equal(formatCredits(90), "90");
  assert.equal(formatCredits(4.4), "4.4");
  assert.equal(roundCredits(89.30000000000001), 89.3);
  const auth = fs.readFileSync("src/lib/auth.ts", "utf8");
  const bar = fs.readFileSync("src/components/AuthBar.tsx", "utf8");
  assert.match(auth, /credits: roundCredits\(row\.credits/);
  assert.match(bar, /formatCredits\(user\.credits\)/);
});

test("eva image history stores real model name, not channel label", () => {
  const route = fs.readFileSync("src/app/api/gen/image/route.ts", "utf8");
  const page = fs.readFileSync("src/app/image/page.tsx", "utf8");
  assert.match(route, /const modelName = evaImageModel\(model\)\?\.name/);
  assert.match(route, /aspect, modelName, user\.id, ref/);
  assert.match(route, /model: modelName/);
  assert.doesNotMatch(route, /'eva','generate','eva','succeeded'/);
  assert.match(page, /speed: d\.model \?\?/);
});
