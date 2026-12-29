import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VideoFrameGate } from "../src/lib/video-frame-gate.ts";
const page = readFileSync("src/app/page.tsx", "utf8");

test("late image compression cannot replace a newer choice", () => {
  const gate = new VideoFrameGate();
  const stale = gate.begin("first");
  const now = gate.begin("first");
  stale.finish();
  assert.equal(stale.current(), false);
  assert.ok(now.current() && gate.busy);
  now.finish();
  assert.equal(gate.busy, false);
});
test("first/last processing is independent and removals invalidate late callbacks", () => {
  const gate = new VideoFrameGate();
  const first = gate.begin("first");
  const last = gate.begin("last");
  first.finish();
  assert.ok(gate.busy);
  gate.cancel("last");
  assert.equal(last.current(), false);
  assert.equal(gate.busy, false);
  gate.cancel("first");
  assert.equal(first.current(), false);
});
test("one busy gate covers both buttons; submission keeps quote, owner and batch key", () => {
  assert.equal(page.match(/disabled=\{generating \|\| preparing \|\| !priced\}/g)?.length, 2);
  assert.match(page, /generating \|\| submitting.current \|\| frames.current.busy/);
  for (const token of ["expectedCredits", "expectedUserId", "Idempotency-Key", "videoBatch(count,", "flSupported && lastImageFile", "videoMode.status(m)"])
    assert.ok(page.includes(token), token);
});
test("mobile picker stays in viewport and has working billing and edit actions", () => {
  assert.match(page, /id="video-picker"[^>]+fixed inset-x-2[^>]+lg:bottom-auto lg:top-1\/2/);
  assert.match(page, /onClick=\{\(\) => switchBilling\(mode\)\}/);
  assert.match(page, /prompt-input"\)\?\.scrollIntoView/);
  assert.match(page, /共 \{totalQuote\} 积分/);
  assert.match(page, /!openPanel && !lightbox/);
});
