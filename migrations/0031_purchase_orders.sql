-- 0031: manual-payment purchase orders (GPT plan, Jordan approved 2026-12-28).
-- User orders in-site, pays via admin-confirmed channel, admin verifies the
-- official bill (screenshot never counts), system issues a redemption code
-- bound to the purchasing account. Reuses redemption_codes + credit_ledger.
CREATE TABLE purchase_orders(
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id),
 package_id TEXT NOT NULL,
 amount_fen INTEGER NOT NULL CHECK(amount_fen>0),
 credits INTEGER NOT NULL CHECK(credits>0),
 payment_channel TEXT,
 transaction_hash TEXT,
 transaction_tail TEXT,
 status TEXT NOT NULL DEFAULT 'pending_payment'
  CHECK(status IN ('pending_payment','pending_review','paid','issued','redeemed',
   'disputed','refund_pending','partially_refunded','refunded','cancelled','expired')),
 code_id TEXT,
 request_id TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 paid_at INTEGER,
 issued_at INTEGER,
 redeemed_at INTEGER,
 refunded_fen INTEGER NOT NULL DEFAULT 0 CHECK(refunded_fen>=0),
 remark TEXT,
 UNIQUE(user_id,request_id)
);
-- One official transaction can settle at most one order.
CREATE UNIQUE INDEX purchase_orders_txn_unique
 ON purchase_orders(payment_channel,transaction_hash)
 WHERE payment_channel IS NOT NULL AND transaction_hash IS NOT NULL;
-- One order at most one code; one code at most one order (below).
CREATE UNIQUE INDEX purchase_orders_code_unique
 ON purchase_orders(code_id) WHERE code_id IS NOT NULL;
CREATE INDEX purchase_orders_user ON purchase_orders(user_id,created_at DESC);
CREATE INDEX purchase_orders_status ON purchase_orders(status,created_at DESC);

-- Bound / voidable redemption codes. Existing unbound codes keep
-- bound_user_id NULL + status 'active' and behave exactly as before.
ALTER TABLE redemption_codes ADD COLUMN purchase_order_id TEXT;
ALTER TABLE redemption_codes ADD COLUMN bound_user_id TEXT;
ALTER TABLE redemption_codes ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE redemption_codes ADD COLUMN voided_at INTEGER;
ALTER TABLE redemption_codes ADD COLUMN void_reason TEXT;
CREATE UNIQUE INDEX redemption_codes_order_unique
 ON redemption_codes(purchase_order_id) WHERE purchase_order_id IS NOT NULL;

-- Recreate redeem trigger verbatim from 0021 plus bound/void guards, so the
-- database itself refuses a bound code from another account or a voided code.
DROP TRIGGER redeem;
CREATE TRIGGER redeem AFTER UPDATE OF used_by ON redemption_codes BEGIN
 SELECT CASE WHEN OLD.used_by IS NOT NULL OR OLD.used_at IS NOT NULL THEN RAISE(ABORT,'used') END;
 SELECT CASE WHEN COALESCE(OLD.status,'active')<>'active' THEN RAISE(ABORT,'void') END;
 SELECT CASE WHEN OLD.bound_user_id IS NOT NULL AND OLD.bound_user_id<>NEW.used_by
  THEN RAISE(ABORT,'bound') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.used_by,OLD.id,'redeem',OLD.credits);
 UPDATE users SET credits=credits+OLD.credits WHERE id=NEW.used_by AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'unverified') END;
END;

-- Keep the order in sync when its bound code is redeemed (any entry point).
CREATE TRIGGER purchase_order_redeemed AFTER UPDATE OF used_by ON redemption_codes
 WHEN OLD.purchase_order_id IS NOT NULL AND NEW.used_by IS NOT NULL BEGIN
 UPDATE purchase_orders SET status='redeemed',redeemed_at=unixepoch()
  WHERE id=OLD.purchase_order_id AND status='issued';
END;
