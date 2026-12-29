import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("PRICE01 switches open in wrangler vars (survive deploys)", () => {
  const w = read("wrangler.jsonc");
  for (const k of ["XPIVOT25_ENABLED","EVA_ENABLED","EVA_REQUEST_ENABLED","EVA_LLM_ENABLED","EVA_IMAGE_ENABLED"])
    assert.match(w, new RegExp(`"${k}": "true"`));
  for (const k of ["XPIVOT25_ADMISSION","EVA_ADMISSION","EVA_REQUEST_ADMISSION","EVA_LLM_ADMISSION","EVA_IMAGE_ADMISSION"])
    assert.match(w, new RegExp(`"${k}": "open"`));
  assert.match(w, /"PAID_ACCESS": "public"/);
});

test("PRICE01 prices labelled, EVA wired into paid pipeline", () => {
  const page = read("src/app/page.tsx");
  assert.doesNotMatch(page, /90积分\/次 · 1080P 126 · 2K 144 · 4K 180积分\/次/);
  for (const view of [page, read("src/app/canvas/page.tsx")])
    assert.match(view, /videoStartingPrice\(m\)/);
  assert.match(read("src/lib/models.ts"), /积分\/条起/);
  const gen = read("src/app/api/generate/route.ts");
  assert.doesNotMatch(gen, /待真测核账后开启/);
  const paid = read("src/lib/paid.ts");
  assert.match(paid, /processEvaJob/);
  const mig = read("migrations/0020_price01_open_all.sql");
  assert.match(mig, /enabled=1/);
  assert.match(mig, /max_requests=100/);
});
