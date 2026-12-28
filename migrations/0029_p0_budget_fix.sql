-- 0029 P0 + budget fix (2026-12-28, Jordan approved).
-- P0-02: unknown video tasks (supplier result uncertain / query failing /
-- transfer failed) keep their credit hold for manual reconciliation but no
-- longer occupy concurrency: the reserve trigger below is the 0027
-- definition verbatim except the three concurrency counts now exclude
-- state='unknown' (site-wide / per-user / xpivot). Two stuck unknown tasks
-- can no longer block all new video orders.
-- Budget expansion (raise-only via MAX): production image budget
-- (300 fen) was nearly exhausted (299 consumed), which would reject the
-- next image order despite sufficient credits and EVA balance.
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
 UPDATE users SET credits=credits-NEW.credits,frozen=frozen+NEW.credits
 WHERE id=NEW.user_id AND disabled=0 AND credits>=NEW.credits AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;

UPDATE eva_budget SET budget_fen=MAX(budget_fen,100000),
 max_requests=MAX(max_requests,500) WHERE id=1;
UPDATE eva_business_budget SET budget_fen=MAX(budget_fen,60000),
 max_requests=MAX(max_requests,200) WHERE business='video';
UPDATE eva_business_budget SET budget_fen=MAX(budget_fen,30000),
 max_requests=MAX(max_requests,200) WHERE business='image';
UPDATE eva_business_budget SET budget_fen=MAX(budget_fen,10000),
 max_requests=MAX(max_requests,500) WHERE business='llm';
