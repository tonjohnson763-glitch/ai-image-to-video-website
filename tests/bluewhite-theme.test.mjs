import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
function walk(d){return readdirSync(d).flatMap(f=>{const p=join(d,f);return statSync(p).isDirectory()?walk(p):[p]})}
const files=walk("src").filter(p=>/\.(tsx|css)$/.test(p)&&!p.includes("posters"));
const all=files.map(p=>readFileSync(p,"utf8")).join("\n");
test("pine comfort theme tokens present",()=>{
  const css=readFileSync("src/app/globals.css","utf8");
  assert.match(css,/#F3F9F6/); assert.match(css,/#007F62/); assert.match(css,/#132F2B/);
  assert.doesNotMatch(all,/#2563EB/);
});
test("no legacy orange/amber/neutral brand colors",()=>{
  assert.doesNotMatch(all,/#FFAA0A|#ffb52e|\bamber-\d|\bneutral-\d/);
});
test("status colors retained",()=>{ assert.match(all,/#22C55E/); assert.match(all,/#EF4444/); });
