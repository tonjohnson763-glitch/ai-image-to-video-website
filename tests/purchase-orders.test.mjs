import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(name, ctx, next) {
    return next(
      ["./paid", "./bailian", "./paid-env", "./xpivot", "./provider-router", "./storage",
       "./models", "./eva-catalog", "./eva-request-catalog", "./eva-llm-catalog", "./eva",
       "./upstream-error", "./paid-access.ts"].includes(name)
        ? name.replace(/\.ts$/, "") + ".ts"
        : name,
      ctx,
    );
  },
});
const orders = await import("../src/lib/purchase-orders.ts");
const { redeem, digest } = await import("../src/lib/paid.ts");

function setup(t) {
  const raw = new DatabaseSync(":memory:");
  t.after(() => raw.close());
  for (const f of ["0001_init", "0002_auth", "0007_auth_security", "0008_credits",
    "0009_paid_safety", "0010_delivery", "0021_decimal_credits", "0031_purchase_orders"])
    raw.exec(readFileSync("migrations/" + f + ".sql", "utf8"));
  raw.exec(`INSERT INTO users(id,email,password_hash,salt,created_at,email_verified_at,credits)
    VALUES ('a','a@x','','','','yes',0),('b','b@x','','','','yes',0)`);
  const db = {
    prepare(sql) {
      const stmt = raw.prepare(sql);
      return {
        bind: (...args) => ({
          all: async () => ({ results: stmt.all(...args) }),
          first: async () => stmt.get(...args) ?? null,
          run: async () => stmt.run(...args),
        }),
      };
    },
  };
  const balance = (u) => raw.prepare("SELECT credits FROM users WHERE id=?").get(u).credits;
  return { raw, db, balance };
}

test("下单档位服务端定义：KL300暂未开放，幂等requestId不重复建单", async (t) => {
  const { db } = setup(t);
  assert.equal((await orders.createOrder(db, "a", "KL300", "req-300-0001")).status, 403);
  assert.equal((await orders.createOrder(db, "a", "NOPE", "req-nope-001")).status, 400);
  const first = await orders.createOrder(db, "a", "KL075", "req-00000001");
  assert.equal(first.order.amount_fen, 750);
  assert.equal(first.order.credits, 75);
  assert.equal(first.order.status, "pending_payment");
  const again = await orders.createOrder(db, "a", "KL075", "req-00000001");
  assert.equal(again.order.id, first.order.id);
  assert.equal((await orders.createOrder(db, "a", "KL150", "req-00000001")).status, 409);
  // 他人查不到订单
  assert.equal(await orders.getOrder(db, "b", first.order.id), null);
});

test("claim只登记尾号不改余额不标到账；确认到账流水去重", async (t) => {
  const { db, balance } = setup(t);
  const { order } = await orders.createOrder(db, "a", "KL150", "req-00000002");
  const claimed = await orders.claimOrder(db, "a", order.id, "8899");
  assert.equal(claimed.order.status, "pending_review");
  assert.equal(balance("a"), 0);
  const confirmed = await orders.adminConfirmOrder(db, order.id, "微信", "42000012345678899", "核账");
  assert.equal(confirmed.order.status, "paid");
  assert.equal(confirmed.order.transaction_tail, "8899");
  // 同流水重复确认同一订单幂等；关联其他订单拒绝
  assert.equal((await orders.adminConfirmOrder(db, order.id, "微信", "42000012345678899", "核账")).order.status, "paid");
  const { order: other } = await orders.createOrder(db, "b", "KL075", "req-00000003");
  assert.equal((await orders.adminConfirmOrder(db, other.id, "微信", "42000012345678899", "核账")).status, 409);
});

test("发码幂等、绑定兑换、他人不可兑、重复兑换不重复加分", async (t) => {
  const { db, balance } = setup(t);
  const { order } = await orders.createOrder(db, "a", "KL075", "req-00000004");
  assert.equal((await orders.adminIssueOrder(db, order.id, "未付")).status, 409);
  await orders.adminConfirmOrder(db, order.id, "支付宝", "2026122800001111", "核账");
  const issued = await orders.adminIssueOrder(db, order.id, "发码");
  assert.ok(issued.code);
  const again = await orders.adminIssueOrder(db, order.id, "发码");
  assert.equal(again.order.code_id, issued.order.code_id);
  assert.equal(again.code, undefined);
  // 他人拿明文码兑换失败
  assert.equal(await redeem(db, "b", issued.code), null);
  assert.equal(balance("b"), 0);
  // 本人一键兑换 + 重复提交
  assert.equal((await orders.redeemOrder(db, "a", order.id)).amount, 75);
  assert.equal(balance("a"), 75);
  assert.equal((await orders.redeemOrder(db, "a", order.id)).amount, 75);
  assert.equal(balance("a"), 75);
  assert.equal((await orders.getOrder(db, "a", order.id)).status, "redeemed");
});

test("退款：未兑换作废码不可兑；已兑换精确扣回；防重复退款", async (t) => {
  const { db, balance } = setup(t);
  // 未兑换 -> 作废
  const { order: o1 } = await orders.createOrder(db, "a", "KL075", "req-00000005");
  await orders.adminConfirmOrder(db, o1.id, "微信", "42000099998888777", "核账");
  const i1 = await orders.adminIssueOrder(db, o1.id, "发码");
  const r1 = await orders.adminRefundOrder(db, o1.id, "退款");
  assert.equal(r1.order.status, "refunded");
  assert.equal(r1.order.refunded_fen, 750);
  assert.equal(await redeem(db, "a", i1.code), null);
  assert.equal(balance("a"), 0);
  assert.equal((await orders.adminRefundOrder(db, o1.id, "退款")).order.status, "refunded");
  // 已兑换未消费 -> 精确扣回
  const { order: o2 } = await orders.createOrder(db, "a", "KL150", "req-00000006");
  await orders.adminConfirmOrder(db, o2.id, "微信", "42000099998888666", "核账");
  await orders.adminIssueOrder(db, o2.id, "发码");
  await orders.redeemOrder(db, "a", o2.id);
  assert.equal(balance("a"), 150);
  const r2 = await orders.adminRefundOrder(db, o2.id, "退款");
  assert.equal(r2.order.status, "refunded");
  assert.equal(balance("a"), 0);
  await orders.adminRefundOrder(db, o2.id, "退款");
  assert.equal(balance("a"), 0);
});

test("无绑定旧兑换码行为不变", async (t) => {
  const { raw, db, balance } = setup(t);
  raw.prepare(
    "INSERT INTO redemption_codes(id,code_hash,credits,created_at,tail) VALUES(?,?,?,?,?)",
  ).run("legacy-1", await digest("KL-LEGACY-CODE"), 90, new Date().toISOString(), "CODE");
  assert.equal((await redeem(db, "b", "KL-LEGACY-CODE")).amount, 90);
  assert.equal(balance("b"), 90);
  assert.equal((await redeem(db, "b", "KL-LEGACY-CODE")).amount, 90);
  assert.equal(balance("b"), 90);
});

test("BUY-READY-01 rejects new orders by default, still lists existing orders", async (t) => {
  const { db, raw } = setup(t);
  const env = process.env;
  process.env = { ...env };
  const hooks = registerHooks({ resolve(name, ctx, next) {
    if (name === "@/lib/auth" || name === "@/lib/db" || name === "@/lib/ownership")
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(
        'export const getCurrentUser=async()=>({id:"a"}),requireVerified=()=>null,disabled=async()=>false,getDb=async()=>globalThis.orderFixture') };
    if (name.startsWith("@/")) return next(new URL("../src/" + name.slice(2) + ".ts", import.meta.url).href, ctx);
    return next(name, ctx);
  }});
  globalThis.orderFixture = db;
  t.after(() => { hooks.deregister(); process.env = env; delete globalThis.orderFixture; });
  const { POST, GET } = await import("../src/app/api/buy/orders/route.ts");
  const create = (requestId) => POST(new Request("https://localhost/api/buy/orders", {
    method: "POST", body: JSON.stringify({ packageId: "KL075", requestId }),
  }));
  for (const value of [undefined, "false", "1", ""]) {
    if (value === undefined) delete process.env.MANUAL_PAYMENT_ENABLED;
    else process.env.MANUAL_PAYMENT_ENABLED = value;
    const response = await create("req-disabled");
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "PURCHASE_CLOSED");
    assert.equal(raw.prepare("SELECT count(*) n FROM purchase_orders").get().n, 0);
  }
  process.env.MANUAL_PAYMENT_ENABLED = "true";
  assert.equal((await create("req-enabled-01")).status, 200);
  delete process.env.MANUAL_PAYMENT_ENABLED;
  assert.equal((await create("req-disabled-02")).status, 503);
  const list = await GET(new Request("https://localhost/api/buy/orders"));
  assert.equal((await list.json()).orders.length, 1);
});
