import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync("src/app/api/generate/route.ts", "utf8");

test("mode=eva accepted for EVA models, rejected only for non-EVA", () => {
  assert.match(route, /intent === "eva" && modelDef\.provider !== "eva"/);
  assert.doesNotMatch(route, /if \(intent === "eva"\)\s*\n\s*return NextResponse\.json\(\{ error: "无效模式" \}/);
});

test("mode=real does not block EVA models", () => {
  assert.match(route, /intent === "real" && modelDef\.provider !== "wan" && modelDef\.provider !== "xpivot" && modelDef\.provider !== "eva"/);
});

test("frontend generateMode sends eva for connected EVA models", async () => {
  const models = readFileSync("src/lib/models.ts", "utf8");
  assert.match(models, /provider === "eva"\) return "eva"/);
});
