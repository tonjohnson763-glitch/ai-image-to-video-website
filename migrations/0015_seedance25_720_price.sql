-- E-7.10 / 0015: Seedance 2.5 720P price correction (2026-12-27).
-- Jordan confirmed ¥20 bought 20 platform USD quota => 1 platform USD
-- = ¥1, so 720P official-transfer is ¥5/request (not US$5 at FX 7.5).
-- 720P: sale 90 credits (GPT repriced 2026-12-27, ¥9), estimated cost 500 fen, reserve 600 fen
-- (+20%), fx_rate_bps 10000, price_version 2, still enabled=0.
-- 480P is not in the official-transfer group: paused, stays enabled=0,
-- never substituted with the 480P-GL channel. 0014 is not modified.
-- Round control defaults to 0 requests; enabling one round is a
-- deliberate reviewed admin act. No real generation is opened here.
UPDATE model_prices
 SET credits=90, legacy_reserve_fen=600, output_rate_fen=100,
     fx_rate_bps=10000, price_version=2, enabled=0
 WHERE model='xpivot-seedance25-720' AND resolution='720P' AND duration=5;
UPDATE model_prices SET enabled=0
 WHERE model='xpivot-seedance25-480';
UPDATE xpivot25_round SET max_requests=0 WHERE id=1 AND consumed=0;

-- Reserve trigger: same as 0014 except 720P single cap 4500 -> 600 fen
-- and 2.5 first-round cumulative cap 6750 -> 600 fen. Site unified
-- cumulative cap stays 3000 fen; failed/unknown keep occupying budget.
DROP TRIGGER reserve;
CREATE TRIGGER reserve AFTER INSERT ON wan_jobs BEGIN
 SELECT CASE WHEN NEW.state<>'queued' OR NEW.cost_mode<>'first_frame' OR NEW.day<>date('now','+8 hours')
 OR NOT EXISTS(SELECT 1 FROM wan_quotes WHERE model=NEW.model_id AND resolution=NEW.resolution AND credits=NEW.credits
 AND input_rate_fen=NEW.input_rate_fen AND output_rate_fen=NEW.output_rate_fen AND price_version=NEW.price_version
 AND overhead_bps=NEW.overhead_bps AND estimated_input_seconds=NEW.estimated_input_seconds
 AND estimated_model_cost_fen=NEW.estimated_model_cost_fen AND estimated_cost_fen=NEW.estimated_cost_fen
 AND estimated_cost_fen=NEW.reserved_cost_fen AND billing_type=NEW.billing_type AND billing_currency=NEW.billing_currency AND unit_cost_minor=NEW.unit_cost_minor AND fx_rate_bps=NEW.fx_rate_bps AND upstream_model_id=NEW.upstream_model_id) THEN RAISE(ABORT,'quote') END;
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
        WHEN NEW.model_id='xpivot-seedance25-480' THEN 2250
        WHEN NEW.provider='xpivot' THEN 400 ELSE 800 END
 -- Unified site cumulative budget: ALL models incl. 2.5, any state
 -- (failed/unknown keep occupying budget; no refund-based reuse).
 OR (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
     FROM wan_jobs WHERE day=NEW.day)>3000
 OR (NEW.model_id IN ('xpivot-seedance25-480','xpivot-seedance25-720') AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day
      AND model_id IN ('xpivot-seedance25-480','xpivot-seedance25-720'))>600)
 OR (NEW.provider='xpivot'
     AND NEW.model_id NOT IN ('xpivot-seedance25-480','xpivot-seedance25-720') AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day AND provider='xpivot'
      AND model_id NOT IN ('xpivot-seedance25-480','xpivot-seedance25-720'))>500)
 THEN RAISE(ABORT,'budget') END;
 -- Atomic persistent round claim for 2.5 (rolls back with the statement
 -- if a later check aborts, so a rejected order never burns the slot).
 UPDATE xpivot25_round SET consumed=consumed+1
  WHERE id=1 AND consumed<max_requests
  AND NEW.model_id IN ('xpivot-seedance25-480','xpivot-seedance25-720');
 SELECT CASE WHEN NEW.model_id IN ('xpivot-seedance25-480','xpivot-seedance25-720')
  AND changes()<>1 THEN RAISE(ABORT,'budget') END;
 UPDATE users SET credits=credits-NEW.credits,frozen=frozen+NEW.credits
 WHERE id=NEW.user_id AND disabled=0 AND credits>=NEW.credits AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;
