-- 0033 remediation A (2026-12-30, Jordan approved J01-J18):
-- A-2 decimal-credit float precision. All balance comparisons and
-- arithmetic now quantize to integer tenths (1 credit = 10 units):
-- 91.8-86.4 leaves 5.3999999999999915 as a raw float and a following
-- 5.4 charge was wrongly rejected as insufficient. eva_calls paths
-- were already rounded in 0028; this covers wan_jobs reserve/finish,
-- ledger adjust (grant/remove) and redemption. No schema change, no
-- historical amount changes: only float tails within 1e-6 of a 0.1
-- step are normalized to that step.
UPDATE users SET credits=round(credits,1)
 WHERE abs(credits*10-round(credits*10))<0.000001 AND credits<>round(credits,1);
UPDATE users SET frozen=round(frozen,1)
 WHERE abs(frozen*10-round(frozen*10))<0.000001 AND frozen<>round(frozen,1);

DROP TRIGGER IF EXISTS adjust;
CREATE TRIGGER adjust AFTER INSERT ON credit_ledger WHEN NEW.kind IN ('grant','remove') BEGIN
 UPDATE users SET credits=round(credits+CASE WHEN NEW.kind='grant' THEN NEW.amount ELSE -NEW.amount END,1)
 WHERE id=NEW.user_id AND (NEW.kind='grant' OR round(credits*10)>=round(NEW.amount*10));
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
END;

DROP TRIGGER IF EXISTS finish;
CREATE TRIGGER finish AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 SELECT CASE WHEN NEW.state='failed' AND NEW.manual_ref IS NULL AND NOT
 ((OLD.state='queued' AND NEW.reason='not_submitted') OR (OLD.state IN ('polling','copying') AND NEW.reason='provider_failed'))
 THEN RAISE(ABORT,'review required') END;
 UPDATE users SET frozen=round(frozen-OLD.credits,1),
 credits=round(credits+CASE WHEN NEW.state='failed' THEN OLD.credits ELSE 0 END,1) WHERE id=OLD.user_id;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing user') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
 VALUES(OLD.user_id,OLD.id,CASE WHEN NEW.state='failed' THEN 'refund' ELSE 'settle' END,OLD.credits,NEW.reason);
 INSERT INTO admin_audit(request_id,action,user_id,job_id,amount,reason)
 SELECT NEW.manual_ref,'refund',NEW.user_id,NEW.id,NEW.credits,NEW.reason WHERE NEW.manual_ref IS NOT NULL;
END;

DROP TRIGGER IF EXISTS redeem;
CREATE TRIGGER redeem AFTER UPDATE OF used_by ON redemption_codes BEGIN
 SELECT CASE WHEN OLD.used_by IS NOT NULL OR OLD.used_at IS NOT NULL THEN RAISE(ABORT,'used') END;
 SELECT CASE WHEN COALESCE(OLD.status,'active')<>'active' THEN RAISE(ABORT,'void') END;
 SELECT CASE WHEN OLD.bound_user_id IS NOT NULL AND OLD.bound_user_id<>NEW.used_by
  THEN RAISE(ABORT,'bound') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.used_by,OLD.id,'redeem',OLD.credits);
 UPDATE users SET credits=round(credits+OLD.credits,1) WHERE id=NEW.used_by AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'unverified') END;
END;

-- reserve recreated verbatim from 0029 except the final balance
-- update/compare quantized to integer tenths.
DROP TRIGGER IF EXISTS reserve;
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
 UPDATE eva_test_limits SET consumed_requests=consumed_requests+1,
  consumed_fen=consumed_fen+NEW.reserved_cost_fen
  WHERE model_id=NEW.model_id AND business='video' AND enabled=1
   AND (resolution IS NULL OR resolution=NEW.resolution)
   AND (aspect IS NULL OR aspect=NEW.aspect)
   AND (duration IS NULL OR duration=NEW.duration)
   AND consumed_requests<max_requests
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND NEW.provider='eva';
 SELECT CASE WHEN NEW.provider='eva' AND changes()<>1
  THEN RAISE(ABORT,'unverified') END;
 UPDATE eva_business_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE business='video' AND NEW.provider='eva'
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN NEW.provider='eva' AND changes()<>1
  THEN RAISE(ABORT,'budget') END;
 SELECT CASE WHEN (SELECT count(*) FROM wan_jobs WHERE state NOT IN ('failed','completed','unknown'))>2
 OR (SELECT count(*) FROM wan_jobs WHERE user_id=NEW.user_id AND state NOT IN ('failed','completed','unknown'))>1
 OR (NEW.provider='xpivot' AND
     (SELECT count(*) FROM wan_jobs WHERE provider='xpivot' AND state NOT IN ('failed','completed','unknown'))>1)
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
 UPDATE eva_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE id=1 AND NEW.provider='eva'
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN NEW.provider='eva' AND changes()<>1
  THEN RAISE(ABORT,'budget') END;
 UPDATE users SET credits=round(credits-NEW.credits,1),frozen=round(frozen+NEW.credits,1)
 WHERE id=NEW.user_id AND disabled=0 AND round(credits*10)>=round(NEW.credits*10) AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;

