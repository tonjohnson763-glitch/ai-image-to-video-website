#!/usr/bin/env node
// Read-only migration compatibility check. Creates/changes nothing.
// Local: verifies migrations/ sequence and prints the expected
// d1_migrations rows. Remote (optional, read-only):
//   node scripts/check-migrations.mjs --remote
// runs `wrangler d1 migrations list ai-image-to-video-db --remote`
// and `wrangler d1 execute ... --command "SELECT name FROM d1_migrations"`
// for comparison. Never applies migrations.
import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const files = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
let ok = true;
files.forEach((f, i) => {
  const n = Number(f.slice(0, 4));
  if (n !== i + 1) { console.error(`sequence gap: ${f} expected ${String(i + 1).padStart(4, "0")}`); ok = false; }
  const sql = readFileSync("migrations/" + f, "utf8");
  if (/DROP\s+TABLE\s+(?!IF\s+EXISTS)/i.test(sql)) console.warn(`warn ${f}: DROP TABLE without IF EXISTS`);
});
console.log(`local migrations (${files.length}):`);
for (const f of files) console.log("  " + f);
console.log("expected d1_migrations.name values: same list, in order, no extras");
if (!ok) process.exit(1);
if (process.argv.includes("--remote")) {
  for (const args of [
    ["d1", "migrations", "list", "ai-image-to-video-db", "--remote"],
    ["d1", "execute", "ai-image-to-video-db", "--remote", "--command",
     "SELECT name, applied_at FROM d1_migrations ORDER BY id"],
  ]) {
    console.log("\n$ wrangler " + args.join(" "));
    console.log(execFileSync("node_modules/.bin/wrangler", args, { encoding: "utf8" }));
  }
} else {
  console.log("\nremote not queried (pass --remote for read-only d1_migrations check)");
}
