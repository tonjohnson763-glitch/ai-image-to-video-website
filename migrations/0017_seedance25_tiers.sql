-- 0017: Seedance 2.5 official-transfer tiers (verified 2026-12-27 from
-- XuanShu group description): 720P ¥5, 1080P ¥7, 2K ¥8, 4K ¥10/request.
-- Sale at same 1.8x ratio as 720P (90 credits): 1080P 126, 2K 144,
-- 4K 180 credits; reserve +20% (840/960/1200 fen). ALL enabled=0,
-- generation switches stay off; upstream ids follow 720P pattern and
-- must be re-verified before opening any tier. Round stays 0.
INSERT INTO model_prices(model,resolution,duration,credits,legacy_reserve_fen,
 input_rate_fen,output_rate_fen,estimated_input_seconds,overhead_bps,price_version,
 provider,enabled,billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id)
 VALUES('xpivot-seedance25-1080','1080P',5,126,840,1,140,5,2000,1,'xpivot',0,'per_request','CNY',700,10000,'seedance-2.5-1080p'),
       ('xpivot-seedance25-2k','2K',5,144,960,1,160,5,2000,1,'xpivot',0,'per_request','CNY',800,10000,'seedance-2.5-2k'),
       ('xpivot-seedance25-4k','4K',5,180,1200,1,200,5,2000,1,'xpivot',0,'per_request','CNY',1000,10000,'seedance-2.5-4k')
 ON CONFLICT(model,resolution,duration) DO UPDATE SET
  credits=excluded.credits,legacy_reserve_fen=excluded.legacy_reserve_fen,
  input_rate_fen=excluded.input_rate_fen,output_rate_fen=excluded.output_rate_fen,
  overhead_bps=excluded.overhead_bps,price_version=excluded.price_version,
  provider=excluded.provider,enabled=0,billing_type=excluded.billing_type,
  billing_currency=excluded.billing_currency,unit_cost_minor=excluded.unit_cost_minor,
  fx_rate_bps=excluded.fx_rate_bps,upstream_model_id=excluded.upstream_model_id;
UPDATE xpivot25_round SET max_requests=0 WHERE id=1 AND consumed=0;

DROP VIEW wan_quotes;
CREATE VIEW wan_quotes AS
 SELECT *, (estimated_model_cost_fen*(10000+overhead_bps)+9999)/10000 AS estimated_cost_fen FROM
 (SELECT *,
   CASE WHEN billing_type='per_request'
        THEN (unit_cost_minor*fx_rate_bps+9999)/10000
        WHEN model LIKE 'xpivot-seedance%' THEN output_rate_fen*duration
        ELSE input_rate_fen*estimated_input_seconds+output_rate_fen*duration END
   AS estimated_model_cost_fen
  FROM model_prices
  WHERE duration=5 AND enabled=1
    AND ((model='happywan' AND provider='happywan' AND resolution IN ('480P','720P'))
      OR (model IN ('xpivot-seedance','xpivot-seedance-mini') AND provider='xpivot' AND resolution='480P')
      OR (model='xpivot-seedance25-480' AND provider='xpivot' AND resolution='480P')
      OR (model='xpivot-seedance25-720' AND provider='xpivot' AND resolution='720P')
      OR (model='xpivot-seedance25-1080' AND provider='xpivot' AND resolution='1080P')
      OR (model='xpivot-seedance25-2k' AND provider='xpivot' AND resolution='2K')
      OR (model='xpivot-seedance25-4k' AND provider='xpivot' AND resolution='4K')));

-- Reserve trigger: 0015 version expanded to all 2.5 tiers; single caps
-- per tier, 2.5 cumulative cap 1200 (one 4K), site cap stays 3000.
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
        WHEN NEW.model_id='xpivot-seedance25-1080' THEN 840
        WHEN NEW.model_id='xpivot-seedance25-2k' THEN 960
        WHEN NEW.model_id='xpivot-seedance25-4k' THEN 1200
        WHEN NEW.model_id='xpivot-seedance25-480' THEN 2250
        WHEN NEW.provider='xpivot' THEN 400 ELSE 800 END
 -- Unified site cumulative budget: ALL models incl. 2.5, any state
 -- (failed/unknown keep occupying budget; no refund-based reuse).
 OR (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
     FROM wan_jobs WHERE day=NEW.day)>3000
 OR (NEW.model_id LIKE 'xpivot-seedance25-%' AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day
      AND model_id LIKE 'xpivot-seedance25-%')>600)
 OR (NEW.provider='xpivot'
     AND NEW.model_id NOT LIKE 'xpivot-seedance25-%' AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day AND provider='xpivot'
      AND model_id NOT LIKE 'xpivot-seedance25-%')>500)
 THEN RAISE(ABORT,'budget') END;
 -- Atomic persistent round claim for 2.5 (rolls back with the statement
 -- if a later check aborts, so a rejected order never burns the slot).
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
