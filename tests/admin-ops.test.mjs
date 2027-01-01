import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";

const ops = await import("../src/lib/admin-ops.ts");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("OPS_MODE defaults off, only read/write enable", () => {
  assert.equal(ops.opsMode({}), "off");
  assert.equal(ops.opsMode({ OPS_MODE: "read" }), "read");
  assert.equal(ops.opsMode({ OPS_MODE: "WRITE" }), "write");
  assert.equal(ops.opsMode({ OPS_MODE: "on" }), "off");
  assert.equal(ops.opsImportEnabled({}), false);
  assert.equal(ops.opsImportEnabled({ OPS_IMPORT_ENABLED: "1" }), true);
});

test("state machine legal path and illegal jumps", () => {
  for (const [a, b] of [["pending", "doing"], ["doing", "testing"],
    ["testing", "ready"], ["done", "archived"], ["stopped", "pending"]])
    assert.equal(ops.canTransition(a, b), true, `${a}->${b}`);
  for (const [a, b] of [["pending", "ready"], ["pending", "done"],
    ["ready", "done"], ["archived", "pending"], ["done", "doing"]])
    assert.equal(ops.canTransition(a, b), false, `${a}->${b}`);
});

test("blocked requires reason; done via transition is refused with missing", () => {
  const blocked = ops.validateTransition({ from: "doing", to: "blocked" });
  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.missing, ["blocked_reason"]);
  assert.equal(ops.validateTransition({ from: "doing", to: "blocked", reason: "等额度" }).ok, true);
  const done = ops.validateTransition({ from: "ready", to: "done" });
  assert.equal(done.ok, false);
  assert.equal(done.status, 422);
});

test("completion gate: dual-site evidence + Jordan authorization", () => {
  assert.deepEqual(
    ops.completionMissing({ status: "testing" }),
    ["status:ready", "check:keylife.cyou", "check:hk.keylife.cyou", "authorization:jordan"],
  );
  assert.deepEqual(ops.completionMissing({
    status: "ready",
    checks: [
      { site: "keylife.cyou", evidence: "200 新价" },
      { site: "hk.keylife.cyou", evidence: "200 新价" },
    ],
    authorization: { by: "Jordan", at: "2026-12-30T16:03:59+08:00" },
  }), []);
  // Existing checks count; someone else's authorization does not.
  assert.deepEqual(ops.completionMissing({
    status: "ready",
    existingCheckSites: ["keylife.cyou", "hk.keylife.cyou"],
    authorization: { by: "GPT", at: "2026-12-30" },
  }), ["authorization:jordan"]);
  // Empty evidence does not count.
  assert.deepEqual(ops.completionMissing({
    status: "ready",
    checks: [{ site: "keylife.cyou", evidence: "  " }],
    existingCheckSites: ["hk.keylife.cyou"],
    authorization: { by: "Jordan", at: "2026-12-30" },
  }), ["check:keylife.cyou"]);
});

test("pagination fixed at 20, body cap 16KiB, code format", () => {
  assert.deepEqual(ops.clampPage("3"), { page: 3, limit: 20, offset: 40 });
  assert.deepEqual(ops.clampPage("x"), { page: 1, limit: 20, offset: 0 });
  assert.equal(ops.bodyTooLarge(16 * 1024), false);
  assert.equal(ops.bodyTooLarge(16 * 1024 + 1), true);
  assert.equal(ops.validCode("KL-WAN3-20261230-105"), true);
  assert.equal(ops.validCode("bad code"), false);
});

test("migration 0034 is additive, permanent-history triggers, views", () => {
  const sql = read("migrations/0034_admin_ops.sql");
  for (const t of ["ops_todos", "ops_events", "ops_changelog", "ops_checks", "ops_milestones"])
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${t}`));
  assert.match(sql, /CREATE VIEW IF NOT EXISTS ops_todos_readonly/);
  assert.match(sql, /CREATE VIEW IF NOT EXISTS ops_changelog_readonly/);
  assert.equal((sql.match(/BEFORE DELETE/g) ?? []).length, 3);
  assert.doesNotMatch(sql, /DROP TABLE|ALTER TABLE/i);
  assert.match(sql, /CHECK \(priority IN \('P0','P1','P2','P3'\)\)/);
});

test("API surface exists, DELETE is 405 everywhere, public changelog absent", () => {
  const routes = [
    "src/app/api/admin/todos/route.ts",
    "src/app/api/admin/todos/[id]/route.ts",
    "src/app/api/admin/todos/[id]/transition/route.ts",
    "src/app/api/admin/todos/[id]/milestones/route.ts",
    "src/app/api/admin/todos/[id]/checks/route.ts",
    "src/app/api/admin/todos/[id]/complete/route.ts",
    "src/app/api/admin/todos/[id]/lifecycle/route.ts",
    "src/app/api/admin/changelog/route.ts",
    "src/app/api/admin/events/route.ts",
    "src/app/api/admin/notes/route.ts",
    "src/app/api/admin/ops-import/preview/route.ts",
    "src/app/api/admin/ops-import/apply/route.ts",
  ];
  for (const r of routes) {
    assert.equal(existsSync(new URL(`../${r}`, import.meta.url)), true, r);
    assert.match(read(r), /methodNotAllowed/, r);
  }
  assert.equal(existsSync(new URL("../src/app/changelog", import.meta.url)), false);
  assert.equal(existsSync(new URL("../src/app/api/changelog", import.meta.url)), false);
});

test("admin tabs: 待办/更新日志 after 概览, original nine order kept", () => {
  const page = read("src/app/admin/page.tsx");
  const tabs = page.match(/const tabs = \[(.*?)\];/s)[1];
  const order = [...tabs.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["概览", "待办", "更新日志", "用户", "购买订单",
    "生成任务", "图片任务", "热门提示词", "审核拦截", "邮件队列", "积分兑换码"]);
});

test("first import record is the Wan3 price cut with dual-site checks", () => {
  const r = ops.OPS_IMPORT_RECORD;
  assert.equal(r.code, "KL-WAN3-20261230-105");
  assert.equal(r.status, "done");
  assert.deepEqual(r.checks.map((c) => c.site), ["keylife.cyou", "hk.keylife.cyou"]);
  assert.equal(r.authorization.by, "Jordan");
  assert.deepEqual(ops.completionMissing({
    status: "ready", checks: r.checks, authorization: r.authorization,
  }), []);
});

test("todos with identical priority and timestamp span pages without omissions", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE ops_todos(id INTEGER PRIMARY KEY, priority TEXT, updated_at TEXT)");
  for (let i=1; i<=43; i++) db.prepare("INSERT INTO ops_todos VALUES (?, 'P1', '2026-01-01')").run(i);
  const route = read("src/app/api/admin/todos/route.ts");
  const sql = route.match(/SELECT \* FROM ops_todos [^\x60]+/)[0].replace("${clause}", "");
  const ids = [1,2,3].flatMap(page => {
    const {limit, offset} = ops.clampPage(String(page));
    return db.prepare(sql).all(limit,offset).map(row => row.id);
  });
  assert.deepEqual(ids,Array.from({length:43},(_,i)=>43-i));
  db.close();
});
