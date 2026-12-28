// Manual-payment purchase orders (GPT plan, Jordan approved 2026-12-28).
// Flow: user creates an order in-site -> pays via the admin-confirmed
// channel -> claims payment with the transaction tail -> admin verifies the
// OFFICIAL bill (a screenshot is never proof) and confirms with the full
// transaction id -> system issues a redemption code bound to that account
// -> user redeems in one click. Amounts/packages are server-defined only.
import { digest } from "./paid.ts";

export interface OrderDb {
  prepare(sql: string): {
    bind(...args: unknown[]): {
      all<T>(): Promise<{ results: T[] }>;
      first<T>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
  };
  batch?(statements: unknown[]): Promise<unknown[]>;
}

export const PACKAGES = {
  KL075: { id: "KL075", credits: 75, amountFen: 750, open: true },
  KL150: { id: "KL150", credits: 150, amountFen: 1500, open: true },
  // GPT plan: 300-credit tier stays closed during the first trial batch.
  KL300: { id: "KL300", credits: 300, amountFen: 3000, open: false },
} as const;
export type PackageId = keyof typeof PACKAGES;

export const PAYMENT_WINDOW_SECONDS = 30 * 60;

export interface PurchaseOrder {
  id: string;
  user_id: string;
  package_id: string;
  amount_fen: number;
  credits: number;
  payment_channel: string | null;
  transaction_tail: string | null;
  status: string;
  code_id: string | null;
  request_id: string;
  created_at: number;
  paid_at: number | null;
  issued_at: number | null;
  redeemed_at: number | null;
  refunded_fen: number;
  remark: string | null;
}

const ORDER_COLS =
  "id,user_id,package_id,amount_fen,credits,payment_channel,transaction_tail,status,code_id,request_id,created_at,paid_at,issued_at,redeemed_at,refunded_fen,remark";

export function publicOrder(o: PurchaseOrder) {
  return {
    id: o.id,
    packageId: o.package_id,
    amountFen: o.amount_fen,
    amountYuan: o.amount_fen / 100,
    credits: o.credits,
    status: o.status,
    paymentChannel: o.payment_channel,
    transactionTail: o.transaction_tail,
    createdAt: o.created_at,
    expiresAt: o.created_at + PAYMENT_WINDOW_SECONDS,
    paidAt: o.paid_at,
    issuedAt: o.issued_at,
    redeemedAt: o.redeemed_at,
    refundedFen: o.refunded_fen,
  };
}

function newOrderId(): string {
  const rand = [...crypto.getRandomValues(new Uint8Array(6))]
    .map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32])
    .join("");
  return `KL-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

// Lazy expiry: unpaid orders past the 30-minute window become 'expired'.
// A late real payment still goes through claim -> manual review, never
// silently swallowed.
async function expireStale(db: OrderDb) {
  await db
    .prepare(
      "UPDATE purchase_orders SET status='expired' WHERE status='pending_payment' AND created_at<unixepoch()-?",
    )
    .bind(PAYMENT_WINDOW_SECONDS)
    .run()
    .catch(() => null);
}

export async function createOrder(
  db: OrderDb,
  userId: string,
  packageId: string,
  requestId: string,
): Promise<{ order: PurchaseOrder } | { error: string; status: number }> {
  const pkg = PACKAGES[packageId as PackageId];
  if (!pkg) return { error: "档位不存在", status: 400 };
  if (!pkg.open) return { error: "该档位暂未开放", status: 403 };
  if (!/^[-_a-zA-Z0-9]{8,100}$/.test(requestId))
    return { error: "请求编号无效", status: 400 };
  await expireStale(db);
  const id = newOrderId();
  await db
    .prepare(
      `INSERT INTO purchase_orders(id,user_id,package_id,amount_fen,credits,request_id)
       VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,request_id) DO NOTHING`,
    )
    .bind(id, userId, pkg.id, pkg.amountFen, pkg.credits, requestId)
    .run();
  const order = await db
    .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE user_id=? AND request_id=?`)
    .bind(userId, requestId)
    .first<PurchaseOrder>();
  if (!order) return { error: "下单失败，请重试", status: 503 };
  if (order.package_id !== pkg.id)
    return { error: "请求编号已用于其他档位", status: 409 };
  return { order };
}

export async function getOrder(db: OrderDb, userId: string, id: string) {
  await expireStale(db);
  return db
    .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE id=? AND user_id=?`)
    .bind(id, userId)
    .first<PurchaseOrder>();
}

export async function listUserOrders(db: OrderDb, userId: string) {
  await expireStale(db);
  const rows = await db
    .prepare(
      `SELECT ${ORDER_COLS} FROM purchase_orders WHERE user_id=? ORDER BY created_at DESC LIMIT 20`,
    )
    .bind(userId)
    .all<PurchaseOrder>();
  return rows.results ?? [];
}

// "I have paid" claim: records the tail for the admin to match against the
// official bill. Never touches balance, never marks the order paid.
export async function claimOrder(
  db: OrderDb,
  userId: string,
  id: string,
  tail: string,
): Promise<{ order: PurchaseOrder } | { error: string; status: number }> {
  if (!/^[A-Za-z0-9]{4,12}$/.test(tail))
    return { error: "请填写交易流水尾号（最后4-12位）", status: 400 };
  await expireStale(db);
  await db
    .prepare(
      `UPDATE purchase_orders SET status='pending_review',transaction_tail=?
       WHERE id=? AND user_id=? AND status IN ('pending_payment','expired','pending_review')`,
    )
    .bind(tail, id, userId)
    .run();
  const order = await getOrder(db, userId, id);
  if (!order) return { error: "订单不存在", status: 404 };
  if (order.status !== "pending_review")
    return { error: "订单状态不允许提交核实", status: 409 };
  return { order };
}

// Admin confirms real arrival from the official bill. Full transaction id
// is stored only as a hash (+tail); the same transaction can never settle
// a second order (unique index + explicit check).
export async function adminConfirmOrder(
  db: OrderDb,
  id: string,
  channel: string,
  transactionId: string,
  remark: string,
): Promise<{ order: PurchaseOrder } | { error: string; status: number }> {
  channel = channel.trim();
  transactionId = transactionId.trim();
  if (!channel || channel.length > 32 || transactionId.length < 6 || transactionId.length > 128)
    return { error: "请填写支付渠道和完整交易流水号", status: 400 };
  const hash = await digest(`${channel}:${transactionId}`);
  const tail = transactionId.slice(-4);
  const existing = await db
    .prepare(`SELECT ${ORDER_COLS},transaction_hash FROM purchase_orders WHERE id=?`)
    .bind(id)
    .first<PurchaseOrder & { transaction_hash: string | null }>();
  if (!existing) return { error: "订单不存在", status: 404 };
  if (existing.transaction_hash) {
    return existing.transaction_hash === hash && existing.payment_channel === channel
      ? { order: existing }
      : { error: "该订单已确认到账，流水不一致", status: 409 };
  }
  if (!["pending_payment", "pending_review", "expired", "disputed"].includes(existing.status))
    return { error: "订单状态不允许确认到账", status: 409 };
  try {
    await db
      .prepare(
        `UPDATE purchase_orders SET status='paid',payment_channel=?,transaction_hash=?,
         transaction_tail=?,paid_at=unixepoch(),remark=?
         WHERE id=? AND transaction_hash IS NULL`,
      )
      .bind(channel, hash, tail, remark || existing.remark, id)
      .run();
  } catch {
    return { error: "该交易流水已关联其他订单", status: 409 };
  }
  const order = await db
    .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE id=?`)
    .bind(id)
    .first<PurchaseOrder>();
  if (!order || order.status !== "paid") return { error: "确认失败，请重试", status: 503 };
  return { order };
}

// Idempotent issue: exactly one bound code per order, however often the
// admin clicks. Plaintext is returned only on first issue; the user
// normally redeems in one click without ever seeing it.
export async function adminIssueOrder(
  db: OrderDb,
  id: string,
  reason: string,
): Promise<{ order: PurchaseOrder; code?: string } | { error: string; status: number }> {
  const order = await db
    .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE id=?`)
    .bind(id)
    .first<PurchaseOrder>();
  if (!order) return { error: "订单不存在", status: 404 };
  if (order.code_id) return { order };
  if (order.status !== "paid") return { error: "订单尚未确认到账，不能发码", status: 409 };
  const raw = [...crypto.getRandomValues(new Uint8Array(24))]
    .map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32])
    .join("");
  const code = `KL-${raw.slice(0, 4)}-${raw.slice(4)}`;
  const codeId = crypto.randomUUID();
  try {
    await db
      .prepare(
        `INSERT INTO redemption_codes
         (id,code_hash,credits,created_at,tail,issue_reason,purchase_order_id,bound_user_id,status)
         VALUES(?,?,?,?,?,?,?,?, 'active')`,
      )
      .bind(
        codeId,
        await digest(code),
        order.credits,
        new Date().toISOString(),
        code.slice(-4),
        reason,
        order.id,
        order.user_id,
      )
      .run();
  } catch {
    // Lost a race: another issue already created the one code for this order.
    const again = await db
      .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE id=?`)
      .bind(id)
      .first<PurchaseOrder>();
    if (again?.code_id) return { order: again };
    return { error: "发码失败，请重试", status: 503 };
  }
  await db
    .prepare(
      "UPDATE purchase_orders SET status='issued',code_id=?,issued_at=unixepoch() WHERE id=? AND code_id IS NULL",
    )
    .bind(codeId, id)
    .run();
  const issued = await db
    .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE id=?`)
    .bind(id)
    .first<PurchaseOrder>();
  return { order: issued ?? order, code };
}

// One-click redeem of the order's bound code. Repeat calls return the
// original result without double-crediting.
export async function redeemOrder(
  db: OrderDb,
  userId: string,
  id: string,
): Promise<{ amount: number; order: PurchaseOrder } | { error: string; status: number }> {
  const order = await getOrder(db, userId, id);
  if (!order) return { error: "订单不存在", status: 404 };
  if (!order.code_id) return { error: "订单尚未发码", status: 409 };
  await db
    .prepare(
      `UPDATE redemption_codes SET used_by=?,used_at=datetime('now')
       WHERE id=? AND used_by IS NULL AND used_at IS NULL
         AND bound_user_id=? AND COALESCE(status,'active')='active'`,
    )
    .bind(userId, order.code_id, userId)
    .run()
    .catch(() => null);
  const row = await db
    .prepare("SELECT credits AS amount FROM redemption_codes WHERE id=? AND used_by=?")
    .bind(order.code_id, userId)
    .first<{ amount: number }>();
  if (!row) return { error: "兑换码已作废或不可用", status: 409 };
  const fresh = (await getOrder(db, userId, id)) ?? order;
  return { amount: row.amount, order: fresh };
}

// Refund registration. Cash goes back through the original channel by the
// admin; here we revoke the entitlement exactly once:
//  - code not redeemed -> void it, order refunded;
//  - code redeemed and credits still there -> deduct exactly the order's
//    credits via the ledger ('remove'), order refunded;
//  - balance already spent -> refuse, needs manual handling (no partial
//    silent clawback).
export async function adminRefundOrder(
  db: OrderDb,
  id: string,
  reason: string,
): Promise<{ order: PurchaseOrder } | { error: string; status: number }> {
  const order = await db
    .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE id=?`)
    .bind(id)
    .first<PurchaseOrder>();
  if (!order) return { error: "订单不存在", status: 404 };
  if (order.refunded_fen > 0 || order.status === "refunded") return { order };
  if (!["paid", "issued", "redeemed"].includes(order.status))
    return { error: "订单未确认到账，无需退款登记", status: 409 };

  const code = order.code_id
    ? await db
        .prepare("SELECT id,used_by,status FROM redemption_codes WHERE id=?")
        .bind(order.code_id)
        .first<{ id: string; used_by: string | null; status: string | null }>()
    : null;

  if (code && !code.used_by) {
    await db
      .prepare(
        `UPDATE redemption_codes SET status='void',voided_at=unixepoch(),void_reason=?
         WHERE id=? AND used_by IS NULL AND COALESCE(status,'active')='active'`,
      )
      .bind(reason, code.id)
      .run();
  } else if (code?.used_by) {
    try {
      await db
        .prepare(
          `INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
           VALUES(?,?,'remove',?,?) ON CONFLICT(ref,kind) DO NOTHING`,
        )
        .bind(order.user_id, `purchase-refund:${order.id}`, order.credits, reason)
        .run();
    } catch {
      return { error: "积分已部分消费，余额不足以全额扣回，请人工核查", status: 409 };
    }
    const deducted = await db
      .prepare("SELECT amount FROM credit_ledger WHERE ref=? AND kind='remove'")
      .bind(`purchase-refund:${order.id}`)
      .first<{ amount: number }>();
    if (!deducted) return { error: "扣回失败，请人工核查", status: 503 };
  }
  await db
    .prepare(
      `UPDATE purchase_orders SET status='refunded',refunded_fen=amount_fen,remark=?
       WHERE id=? AND refunded_fen=0`,
    )
    .bind(reason, id)
    .run();
  const fresh = await db
    .prepare(`SELECT ${ORDER_COLS} FROM purchase_orders WHERE id=?`)
    .bind(id)
    .first<PurchaseOrder>();
  return { order: fresh ?? order };
}

export async function adminListOrders(db: OrderDb, status?: string) {
  await expireStale(db);
  const sql = status
    ? `SELECT ${ORDER_COLS},(SELECT email FROM users WHERE id=purchase_orders.user_id) AS email
       FROM purchase_orders WHERE status=? ORDER BY created_at DESC LIMIT 100`
    : `SELECT ${ORDER_COLS},(SELECT email FROM users WHERE id=purchase_orders.user_id) AS email
       FROM purchase_orders ORDER BY (status='pending_review') DESC,created_at DESC LIMIT 100`;
  const stmt = db.prepare(sql);
  const rows = status
    ? await stmt.bind(status).all<PurchaseOrder & { email: string }>()
    : await stmt.bind().all<PurchaseOrder & { email: string }>();
  return rows.results ?? [];
}
