import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const lib = readFileSync("src/lib/eva-audio.ts", "utf8");
const gen = readFileSync("src/app/api/gen/audio/route.ts", "utf8");
const status = readFileSync("src/app/api/gen/audio/status/[id]/route.ts", "utf8");
const page = readFileSync("src/app/audio/page.tsx", "utf8");
const nav = readFileSync("src/components/Nav.tsx", "utf8");
const mig = readFileSync("migrations/0036_eva_audio.sql", "utf8");
test("seed audio upstream and pricing", () => {
  assert.match(lib, /seed-audio-1\.5/);
  assert.match(lib, /audio\/generations/);
  assert.match(lib, /audio\/tasks/);
  assert.match(lib, /0\.015/);
  assert.match(lib, /EVA_AUDIO_CREDITS_PER_SEC = 0\.3/);
});
test("hold settle refund wiring", () => {
  assert.match(gen, /business.*audio|'audio'/);
  assert.match(gen, /held/);
  const settle = readFileSync("src/lib/audio-settlement.ts", "utf8");
  for (const route of [gen, status]) {
    assert.match(route, /failAudio/);
    assert.match(route, /completeAudio/);
  }
  assert.match(settle, /billed_credits/);
  assert.match(settle, /refundCall/);
});
test("audio page and nav visible", () => {
  assert.match(page, /Seed Audio 1\.5/);
  assert.match(page, /\/api\/gen\/audio/);
  assert.match(nav, /\/audio/);
  assert.match(mig, /eva-audio-seed-1\.5/);
});

test("upstream scenario and task shape", () => {
  assert.match(lib, /scenario: "omni-dubbing"/);
  assert.doesNotMatch(lib, /scene: "omni-dubbing"/);
  assert.doesNotMatch(lib, /duration: seconds/);
  assert.match(lib, /first\?\.task_id/);
  assert.match(lib, /result.*audios|audios/);
  assert.match(lib, /firstAudio\?\.url/);
  assert.match(gen, /console\.error\("audio_submit_failed"/);
});

test("audio billing idempotency", () => {
  assert.match(page, /keylife-audio-intent/);
  assert.doesNotMatch(page, /"Idempotency-Key": crypto\.randomUUID\(\)/);
  assert.match(gen, /raced/);
  assert.match(gen, /evaAudioCreate\(prompt, cap, ref\)/);
  assert.match(lib, /1\.5/);
  assert.match(status, /httpsAudio\(result\.audioUrl\)/);
});
