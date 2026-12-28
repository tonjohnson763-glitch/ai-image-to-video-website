#!/usr/bin/env node
// Read-only migration compatibility check. Creates/changes nothing.
// Local: verifies migrations/ sequence and prints the expected
// d1_migrations rows. Remote (optional, read-only):
//   node scripts/check-migrations.mjs --remote
// prints `wrangler d1 migrations list ai-image-to-video-db --remote`
// and `wrangler d1 execute ... --command "SELECT name FROM d1_migrations"`
// for comparison. Never applies migrations.
import { readdirSync, readFileSync } from "node:fs";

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
  // Print-only: never spawn wrangler from this script (risk-scan hardening).
  console.log("\nrun manually (read-only):");
  console.log("  wrangler d1 migrations list ai-image-to-video-db --remote");
  console.log('  wrangler d1 execute ai-image-to-video-db --remote --command "SELECT name, applied_at FROM d1_migrations ORDER BY id"');
} else {
  console.log("\nremote not queried (pass --remote to print the read-only commands)");
}
