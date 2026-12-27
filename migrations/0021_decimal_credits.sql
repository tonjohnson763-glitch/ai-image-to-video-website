-- 0021: decimal credits (Jordan 2026-12-28: single-charge minimum
-- 0.1 credit, sale prices rounded up to 0.1). The integer-only
-- guards from 0008/0009 rejected every decimal freeze/deduction as
-- 'balance' ("可用积分不足") even with sufficient balance: EVA
-- video/language/image charges are decimal (e.g. 4.4 credits).
-- Allow 0.1-granularity amounts; negative and finer amounts still
-- abort. Ledger rows, triggers, index and credit_check preserved.
DROP TRIGGER block_negative_balance;
CREATE TRIGGER block_negative_balance BEFORE UPDATE OF credits ON users
 WHEN NEW.credits<0 OR abs(NEW.credits*10-round(NEW.credits*10))>0.000001
 BEGIN SELECT RAISE(ABORT,'balance'); END;
DROP VIEW credit_check;
DROP TRIGGER redeem;
DROP TRIGGER reserve;
DROP TRIGGER finish;
CREATE TABLE credit_ledger_new(
 id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 ref TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('grant','remove','opening','redeem','hold','settle','refund')),
 amount REAL NOT NULL CHECK(amount>0 AND abs(amount*10-round(amount*10))<0.000001),
 created INTEGER NOT NULL DEFAULT(unixepoch()), reason TEXT, UNIQUE(ref,kind)
);
INSERT INTO credit_ledger_new(id,user_id,ref,kind,amount,created,reason)
 SELECT id,user_id,ref,kind,amount,created,reason FROM credit_ledger;
DROP TABLE credit_ledger;
ALTER TABLE credit_ledger_new RENAME TO credit_ledger;
CREATE TRIGGER immutable_update BEFORE UPDATE ON credit_ledger BEGIN
 SELECT RAISE(ABORT,'immutable');
END;
CREATE TRIGGER immutable_delete BEFORE DELETE ON credit_ledger BEGIN
 SELECT RAISE(ABORT,'immutable');
END;
CREATE TRIGGER adjust AFTER INSERT ON credit_ledger WHEN NEW.kind IN ('grant','remove') BEGIN
 UPDATE users SET credits=credits+CASE WHEN NEW.kind='grant' THEN NEW.amount ELSE -NEW.amount END
 WHERE id=NEW.user_id AND (NEW.kind='grant' OR credits>=NEW.amount);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
END;
CREATE UNIQUE INDEX adjustment_once ON credit_ledger(ref) WHERE kind IN ('grant','remove');
CREATE TRIGGER adjustment_audit AFTER INSERT ON credit_ledger WHEN NEW.kind IN ('grant','remove') BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,amount,reason)
 VALUES(NEW.ref,NEW.kind,NEW.user_id,NEW.amount,NEW.reason);
END;
CREATE VIEW credit_check AS
 SELECT u.id,u.credits,u.frozen,
 coalesce(sum(CASE WHEN l.kind IN ('grant','opening','redeem','refund') THEN l.amount
 WHEN l.kind IN ('hold','remove') THEN -l.amount ELSE 0 END),0) AS ledger_available,
 coalesce(sum(CASE WHEN l.kind='hold' THEN l.amount WHEN l.kind IN ('settle','refund') THEN -l.amount ELSE 0 END),0) AS ledger_frozen
 FROM users u LEFT JOIN credit_ledger l ON u.id=l.user_id GROUP BY u.id;

-- Recreate cross-table triggers dropped for the ledger rebuild,
-- verbatim from 0008 (redeem), 0019 (finish), 0020 (reserve).
CREATE TRIGGER redeem AFTER UPDATE OF used_by ON redemption_codes BEGIN
 SELECT CASE WHEN OLD.used_by IS NOT NULL OR OLD.used_at IS NOT NULL THEN RAISE(ABORT,'used') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.used_by,OLD.id,'redeem',OLD.credits);
 UPDATE users SET credits=credits+OLD.credits WHERE id=NEW.used_by AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'unverified') END;
END;
CREATE TRIGGER finish AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 SELECT CASE WHEN NEW.state='failed' AND NEW.manual_ref IS NULL AND NOT
 ((OLD.state='queued' AND NEW.reason='not_submitted') OR (OLD.state='polling' AND NEW.reason='provider_failed'))
 THEN RAISE(ABORT,'review required') END;
 UPDATE users SET frozen=frozen-OLD.credits,
 credits=credits+CASE WHEN NEW.state='failed' THEN OLD.credits ELSE 0 END WHERE id=OLD.user_id;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing user') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
 VALUES(OLD.user_id,OLD.id,CASE WHEN NEW.state='failed' THEN 'refund' ELSE 'settle' END,OLD.credits,NEW.reason);
 INSERT INTO admin_audit(request_id,action,user_id,job_id,amount,reason)
 SELECT NEW.manual_ref,'refund',NEW.user_id,NEW.id,NEW.credits,NEW.reason WHERE NEW.manual_ref IS NOT NULL;
END;
CREATE TRIGGER reserve AFTER INSERT ON wan_jobs BEGIN
 SELECT CASE WHEN NEW.state<>'queued' OR NEW.cost_mode<>'first_frame' OR NEW.day<>date('now','+8 hours')
 OR (NEW.provider<>'eva' AND NOT EXISTS(SELECT 1 FROM wan_quotes WHERE model=NEW.model_id AND resolution=NEW.resolution AND credits=NEW.credits
 AND input_rate_fen=NEW.input_rate_fen AND output_rate_fen=NEW.output_rate_fen AND price_version=NEW.price_version
 AND overhead_bps=NEW.overhead_bps AND estimated_input_seconds=NEW.estimated_input_seconds
 AND estimated_model_cost_fen=NEW.estimated_model_cost_fen AND estimated_cost_fen=NEW.estimated_cost_fen
 AND estimated_cost_fen=NEW.reserved_cost_fen AND billing_type=NEW.billing_type AND billing_currency=NEW.billing_currency AND unit_cost_minor=NEW.unit_cost_minor AND fx_rate_bps=NEW.fx_rate_bps AND upstream_model_id=NEW.upstream_model_id))
 OR (NEW.provider='eva' AND (NEW.credits<=0 OR NEW.reserved_cost_fen<=0 OR NEW.upstream_model_id=''))
 THEN RAISE(ABORT,'quote') END;
 SELECT CASE WHEN NEW.provider='happywan' AND (SELECT paused FROM wan_health WHERE id=1)=1
 THEN RAISE(ABORT,'paused') END;
 SELECT CASE WHEN NEW.provider='xpivot' AND (SELECT paused FROM xpivot_health WHERE id=1)=1
 THEN RAISE(ABORT,'paused') END;
 SELECT CASE WHEN (SELECT count(*) FROM wan_jobs WHERE state NOT IN ('failed','completed'))>2
 OR (SELECT count(*) FROM wan_jobs WHERE user_id=NEW.user_id AND state NOT IN ('failed','completed'))>1
 OR (NEW.provider='xpivot' AND
     (SELECT count(*) FROM wan_jobs WHERE provider='xpivot' AND state NOT IN ('failed','completed'))>1)
 THEN RAISE(ABORT,'concurrency') END;
 SELECT CASE WHEN NEW.reserved_cost_fen>CASE
        WHEN NEW.model_id='xpivot-seedance25-720' THEN 600
        WHEN NEW.model_id='xpivot-seedance25-1080' THEN 840
        WHEN NEW.model_id='xpivot-seedance25-2k' THEN 960
        WHEN NEW.model_id='xpivot-seedance25-4k' THEN 1200
        WHEN NEW.model_id='xpivot-seedance25-480' THEN 2250
        WHEN NEW.provider='eva' THEN 3000
        WHEN NEW.provider='xpivot' THEN 400 ELSE 800 END
 OR (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
     FROM wan_jobs WHERE day=NEW.day)>3000
 OR (NEW.model_id LIKE 'xpivot-seedance25-%' AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day
      AND model_id LIKE 'xpivot-seedance25-%')>3000)
 OR (NEW.provider='xpivot'
     AND NEW.model_id NOT LIKE 'xpivot-seedance25-%' AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day AND provider='xpivot'
      AND model_id NOT LIKE 'xpivot-seedance25-%')>500)
 THEN RAISE(ABORT,'budget') END;
 UPDATE xpivot25_round SET consumed=consumed+1
  WHERE id=1 AND consumed<max_requests
  AND NEW.model_id LIKE 'xpivot-seedance25-%';
 SELECT CASE WHEN NEW.model_id LIKE 'xpivot-seedance25-%'
  AND changes()<>1 THEN RAISE(ABORT,'budget') END;
 UPDATE users SET credits=credits-NEW.credits,frozen=frozen+NEW.credits
 WHERE id=NEW.user_id AND disabled=0 AND credits>=NEW.credits AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;
