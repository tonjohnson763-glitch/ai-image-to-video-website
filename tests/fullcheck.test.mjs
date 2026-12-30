import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("fullcheck: EVA job status/download/history chain", () => {
  const status = read("src/app/api/status/[id]/route.ts");
  assert.match(status, /id\.startsWith\("eva-"\)/);
  assert.match(status, /job\.provider === "eva" \? "eva"/);
  const history = read("src/app/api/history/route.ts");
  assert.match(history, /t\.provider === "eva" \? "EVA"/);
  const page = read("src/app/page.tsx");
  assert.match(page, /taskId\.startsWith\("eva-"\)/);
  assert.match(page, /batch\.current = videoBatch/);
});

test("fullcheck: MJ real path gated, mode counts EVA, no float tails", () => {
  // Legacy MJ real path hard-disabled (P0-01): no supplier call remains.
  assert.doesNotMatch(read("src/app/api/image/generate/route.ts"), /createMjGenerate\(/);
  assert.match(read("src/app/api/image/upscale/route.ts"), /legacy_upscale_disabled/);
  assert.match(read("src/lib/mode-status.ts"), /"eva"/);
  assert.match(read("src/lib/models.ts"), /Math\.round\(rate \* 18 \* 10000\) \/ 10000/);
});

test("fullcheck: language billing, idempotency, timeouts, migration 0023", () => {
  const chat = read("src/app/api/eva-assistant/chat/route.ts");
  assert.match(chat, /billed_credits/);
  assert.match(chat, /Idempotency-Key/);
  assert.match(read("src/app/api/eva-image/generate/route.ts"), /Idempotency-Key/);
  const llm = read("src/lib/eva-llm.ts");
  assert.match(llm, /max_tokens: outputCap\(modelId\)/);
  assert.match(llm, /AbortSignal\.timeout/);
  const mig = read("migrations/0023_fullcheck_fixes.sql");
  assert.match(mig, /OLD\.state IN \('polling','copying'\)/);
});
