-- 0020 PRICE01: open all lines that have keys/prices (Jordan 2026-12-28).
-- Sale price = purchase cost x1.8, 1 yuan = 10 credits, labelled on site.
-- XuanShu Seedance 2.5 four tiers + EVA per-second rows enabled; round
-- cap raised; reserve trigger: EVA orders quote-checked in code, site
-- cumulative budget stays 3000 fen/day, 2.5 cumulative raised to 3000.
UPDATE model_prices SET enabled=1
 WHERE provider='xpivot' AND model IN
  ('xpivot-seedance25-720','xpivot-seedance25-1080','xpivot-seedance25-2k','xpivot-seedance25-4k');
UPDATE model_prices SET enabled=1 WHERE provider='eva';
UPDATE xpivot25_round SET max_requests=100 WHERE id=1;
DROP TRIGGER reserve;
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
