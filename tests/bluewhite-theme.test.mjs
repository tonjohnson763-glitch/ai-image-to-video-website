import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
function walk(d){return readdirSync(d).flatMap(f=>{const p=join(d,f);return statSync(p).isDirectory()?walk(p):[p]})}
const files=walk("src").filter(p=>/\.(tsx|css)$/.test(p)&&!p.includes("posters"));
const all=files.map(p=>readFileSync(p,"utf8")).join("\n");
test("blue-white theme tokens present",()=>{
  const css=readFileSync("src/app/globals.css","utf8");
  assert.match(css,/#FFFFFF/); assert.match(css,/#2563EB/); assert.match(css,/#0F172A/);
});
test("no legacy orange/amber/neutral brand colors",()=>{
  assert.doesNotMatch(all,/#FFAA0A|#ffb52e|\bamber-\d|\bneutral-\d/);
});
test("status colors retained",()=>{ assert.match(all,/#22C55E/); assert.match(all,/#EF4444/); });
