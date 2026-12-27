// Rehearse the incremental upgrades against a separate Wrangler database with legacy rows.
import { mkdtempSync, copyFileSync, writeFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const root = mkdtempSync(join(tmpdir(), "keylife-upgrade-"));
const config = join(root, "wrangler.json");
const cfg = JSON.parse(readFileSync("wrangler.local.json", "utf8"));
assert.equal(cfg.d1_databases[0].database_name, "local-only");
writeFileSync(config, JSON.stringify(cfg));
mkdirSync(join(root, "migrations"));
function cli(...args) {
  return execFileSync(
    "node_modules/.bin/wrangler",
    ["d1", ...args, "--local", "--config", config, "--persist-to", root],
    {
      env: { HOME: root, PATH: process.env.PATH, CI: "true", WRANGLER_SEND_METRICS: "false" },
      encoding: "utf8",
    },
  );
}
const execute = (sql) => JSON.parse(cli("execute", "DB", "--json", "--command", sql))[0].results;
function apply(index) {
  for (const name of readdirSync("migrations").filter((n) => Number(n.slice(0, 4)) <= index))
    copyFileSync(join("migrations", name), join(root, "migrations", name));
  assert.match(cli("migrations", "apply", "DB"), new RegExp(String(index).padStart(4,"0") + "_.*✅"));
}
apply(7);
execute(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits,auth_version)
 VALUES('old','old@example.invalid','','','now','yes',100,4);
 INSERT INTO generation_tasks(id,prompt,duration,aspect,mode,status,created_at,updated_at,user_id)
 VALUES('demo','test',5,'16:9','mock','completed','now','now','old');
 INSERT INTO sessions(token_hash,user_id,expires_at,created_at,auth_version) VALUES('fixture','old','2099','now',4);
 CREATE TABLE redemption_codes(id TEXT PRIMARY KEY,code_hash TEXT NOT NULL UNIQUE,credits INTEGER NOT NULL,used_by TEXT,used_at TEXT,created_at TEXT NOT NULL);
 INSERT INTO redemption_codes(id,code_hash,credits,created_at) VALUES('code','fixture',75,'now');`);
apply(8);
execute(
  "INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,cost_fen) VALUES('oldjob','old','fixture','fp','480P',5,75,750)",
);
apply(9);
apply(10);
apply(11);
apply(12);
apply(13);
apply(14);
apply(15);
apply(16);
assert.match(cli("migrations", "apply", "DB"), /No migrations to apply/);
const result =
  execute(`SELECT c.*,j.state,j.reserved_cost_fen,j.actual_cost_fen,u.auth_version,u.email_verified_at,
 (SELECT count(*) FROM sessions) sessions,(SELECT count(*) FROM generation_tasks) history,
 (SELECT count(*) FROM credit_ledger WHERE kind='opening') opening,
 (SELECT count(*) FROM redemption_codes) codes
 FROM credit_check c JOIN wan_jobs j ON j.user_id=c.id JOIN users u ON c.id=u.id`);
assert.deepEqual(result, [
  {
    id: "old",
    credits: 25,
    frozen: 75,
    ledger_available: 25,
    ledger_frozen: 75,
    state: "unknown",
    reserved_cost_fen: 750,
    actual_cost_fen: null,
    auth_version: 4,
    email_verified_at: "yes",
    sessions: 1,
    history: 1,
    opening: 1,
    codes: 1,
  },
]);
console.log("Wrangler local incremental 0007 -> 0008 -> 0009 -> 0010 -> 0011 -> 0012 -> 0013 -> restart", result);
