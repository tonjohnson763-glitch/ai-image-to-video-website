-- Existing 'charged' calls were debited immediately. Only new calls use holds.
ALTER TABLE eva_calls ADD COLUMN held_credits REAL;
ALTER TABLE eva_calls ADD COLUMN billed_credits REAL;
ALTER TABLE image_tasks ADD COLUMN lease_until INTEGER;
ALTER TABLE image_tasks ADD COLUMN lease_owner TEXT;
CREATE INDEX eva_recovery ON eva_calls(state,updated_at);
CREATE INDEX image_recovery ON image_tasks(mode,status,lease_until);

CREATE TRIGGER revoke_disabled AFTER UPDATE OF disabled ON users
 WHEN NEW.disabled=1 AND OLD.disabled=0 BEGIN
 UPDATE users SET auth_version=auth_version+1 WHERE id=NEW.id;
 DELETE FROM sessions WHERE user_id=NEW.id;
END;
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE disabled=1);

-- Keep the budget limits from 0025. One failing check rolls back the whole insert.
DROP TRIGGER eva_calls_reserve;
CREATE TRIGGER eva_calls_reserve AFTER INSERT ON eva_calls BEGIN
 UPDATE eva_test_limits SET consumed_requests=consumed_requests+1,
  consumed_fen=consumed_fen+NEW.reserved_cost_fen
  WHERE model_id=NEW.model_id AND business=NEW.business AND enabled=1
   AND (resolution IS NULL OR resolution=NEW.resolution)
   AND (aspect IS NULL OR aspect=NEW.aspect)
   AND (duration IS NULL OR duration=NEW.duration)
   AND consumed_requests<max_requests
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'unverified') END;
 UPDATE eva_business_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE business=NEW.business
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'budget') END;
 UPDATE eva_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE id=1 AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'budget') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id
   AND disabled=0 AND email_verified_at IS NOT NULL) THEN RAISE(ABORT,'inactive') END;
 SELECT CASE WHEN NEW.state<>'held' OR NEW.held_credits IS NULL OR NEW.held_credits<>NEW.credits
   THEN RAISE(ABORT,'invalid hold') END;
 UPDATE users SET credits=round(credits-NEW.credits,1), frozen=round(frozen+NEW.credits,1)
   WHERE id=NEW.user_id AND round(credits,1)>=NEW.credits;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
   VALUES(NEW.user_id,NEW.id,'hold',NEW.credits,NEW.model_id);
END;

CREATE TRIGGER eva_terminal BEFORE UPDATE OF state ON eva_calls
 WHEN OLD.state IN ('failed_refunded','succeeded') AND NEW.state<>OLD.state BEGIN
 SELECT RAISE(ABORT,'terminal call');
END;
-- 'credits' retains the original quote. The ledger returns the unspent part of
-- the hold and settles the rest, in the very same statement as result delivery.
CREATE TRIGGER eva_finish AFTER UPDATE OF state ON eva_calls
 WHEN NEW.state IN ('failed_refunded','succeeded') AND OLD.state<>NEW.state
 AND OLD.held_credits IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.billed_credits IS NULL OR NEW.billed_credits<0
   OR NEW.billed_credits>OLD.held_credits
   OR (NEW.state='failed_refunded' AND NEW.billed_credits<>0)
   OR (NEW.state='succeeded' AND (NEW.billed_credits=0 OR NEW.result_json IS NULL))
   THEN RAISE(ABORT,'invalid settlement') END;
 UPDATE users SET frozen=round(frozen-OLD.held_credits,1),
   credits=round(credits+OLD.held_credits-NEW.billed_credits,1)
   WHERE id=OLD.user_id AND round(frozen,1)>=OLD.held_credits;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing hold') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
   SELECT OLD.user_id,OLD.id,'settle',NEW.billed_credits,OLD.model_id WHERE NEW.billed_credits>0;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
   SELECT OLD.user_id,OLD.id,'refund',round(OLD.held_credits-NEW.billed_credits,1),OLD.model_id
   WHERE OLD.held_credits>NEW.billed_credits;
END;

-- Old refunds used grant + '-refund'. A lost acknowledgement must not pay twice.
CREATE TRIGGER eva_legacy_refund AFTER UPDATE OF state ON eva_calls
 WHEN NEW.state='failed_refunded' AND OLD.state<>NEW.state AND OLD.held_credits IS NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM credit_ledger WHERE ref=OLD.id AND kind='remove'
   AND user_id=OLD.user_id AND amount=OLD.credits) THEN RAISE(ABORT,'missing debit') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
   SELECT OLD.user_id,OLD.id||'-refund','grant',OLD.credits,OLD.model_id
   WHERE NOT EXISTS(SELECT 1 FROM credit_ledger WHERE ref=OLD.id||'-refund' AND kind='grant'
     AND user_id=OLD.user_id AND amount=OLD.credits);
END;
CREATE TRIGGER eva_image_failure AFTER UPDATE OF state ON eva_calls
 WHEN NEW.business='image' AND NEW.state='failed_refunded' AND OLD.state<>NEW.state BEGIN
 UPDATE image_tasks SET status='failed',error='生成失败，已退积分',updated_at=NEW.updated_at,
   lease_until=NULL,lease_owner=NULL WHERE eva_call_id=NEW.id AND status<>'succeeded';
END;
ALTER TABLE eva_calls ADD COLUMN image_keys TEXT;
CREATE TRIGGER eva_image_success AFTER UPDATE OF state ON eva_calls
 WHEN NEW.business='image' AND NEW.state='succeeded' AND OLD.state<>NEW.state BEGIN
 UPDATE image_tasks SET status='succeeded',images_json=NEW.image_keys,updated_at=NEW.updated_at,
   lease_until=NULL,lease_owner=NULL WHERE eva_call_id=NEW.id AND status='generating'
   AND NEW.image_keys IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'lost image claim') END;
END;

-- Tell pollers that delivery stopped even while the ledger is unavailable.
CREATE TRIGGER eva_image_refund_intent AFTER UPDATE OF state ON eva_calls
 WHEN NEW.business='image' AND NEW.state='refund_pending' AND OLD.state<>NEW.state BEGIN
 UPDATE image_tasks SET status='failed',error='生成失败，退款待核对',updated_at=NEW.updated_at,
   lease_until=NULL,lease_owner=NULL WHERE eva_call_id=NEW.id AND status<>'succeeded';
END;
