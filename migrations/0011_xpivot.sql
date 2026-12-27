-- XuanShu/XPIVOT Seedance as second provider (C-2 mock stage).
-- Reuses wan_jobs orders, credit ledger, queue and delivery; adds provider
-- routing columns and an independent xpivot budget. Real calls stay off in
-- code (XPIVOT_ENABLED default false) until C-1 documentation is verified.
ALTER TABLE wan_jobs ADD COLUMN provider TEXT NOT NULL DEFAULT 'happywan'
 CHECK(provider IN ('happywan','xpivot'));
ALTER TABLE wan_jobs ADD COLUMN model_id TEXT NOT NULL DEFAULT 'happywan';

-- Seedance 480P/5s via XuanShu: sale 75 credits, model cost ¥2.70
-- (¥0.54/s), +20% overhead reserve ¥3.24. Input seconds are not billed
-- separately in this quote; output rate carries the full per-second cost.
INSERT INTO model_prices(model,resolution,duration,credits,legacy_reserve_fen,
 input_rate_fen,output_rate_fen,estimated_input_seconds,overhead_bps,price_version)
 VALUES('xpivot-seedance','480P',5,75,324,54,54,5,2000,1)
 ON CONFLICT(model,resolution,duration) DO NOTHING;

DROP VIEW wan_quotes;
CREATE VIEW wan_quotes AS
 SELECT *, (estimated_model_cost_fen*(10000+overhead_bps)+9999)/10000 AS estimated_cost_fen FROM
 (SELECT *,
   CASE WHEN model='xpivot-seedance' THEN output_rate_fen*duration
        ELSE input_rate_fen*estimated_input_seconds+output_rate_fen*duration END
   AS estimated_model_cost_fen
  FROM model_prices
  WHERE duration=5 AND ((model='happywan' AND resolution IN ('480P','720P'))
                     OR (model='xpivot-seedance' AND resolution='480P')));

DROP TRIGGER reserve;
CREATE TRIGGER reserve AFTER INSERT ON wan_jobs BEGIN
 SELECT CASE WHEN NEW.state<>'queued' OR NEW.cost_mode<>'first_frame' OR NEW.day<>date('now','+8 hours')
 OR NOT EXISTS(SELECT 1 FROM wan_quotes WHERE model=NEW.model_id AND resolution=NEW.resolution AND credits=NEW.credits
 AND input_rate_fen=NEW.input_rate_fen AND output_rate_fen=NEW.output_rate_fen AND price_version=NEW.price_version
 AND overhead_bps=NEW.overhead_bps AND estimated_input_seconds=NEW.estimated_input_seconds
 AND estimated_model_cost_fen=NEW.estimated_model_cost_fen AND estimated_cost_fen=NEW.estimated_cost_fen
 AND estimated_cost_fen=NEW.reserved_cost_fen) THEN RAISE(ABORT,'quote') END;
 SELECT CASE WHEN NEW.provider='happywan' AND (SELECT paused FROM wan_health WHERE id=1)=1
 THEN RAISE(ABORT,'paused') END;
 -- Site concurrency 2, per-user 1, xpivot concurrency 1.
 SELECT CASE WHEN (SELECT count(*) FROM wan_jobs WHERE state NOT IN ('failed','completed'))>2
 OR (SELECT count(*) FROM wan_jobs WHERE user_id=NEW.user_id AND state NOT IN ('failed','completed'))>1
 OR (NEW.provider='xpivot' AND
     (SELECT count(*) FROM wan_jobs WHERE provider='xpivot' AND state NOT IN ('failed','completed'))>1)
 THEN RAISE(ABORT,'concurrency') END;
 -- Site-wide daily budget ¥30; xpivot additionally capped at ¥5/day and
 -- ¥4 per task, happywan single-task cap stays ¥8.
 SELECT CASE WHEN NEW.reserved_cost_fen>CASE WHEN NEW.provider='xpivot' THEN 400 ELSE 800 END
 OR (SELECT sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))) FROM wan_jobs WHERE day=NEW.day)>3000
 OR (NEW.provider='xpivot' AND
     (SELECT sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen)))
      FROM wan_jobs WHERE day=NEW.day AND provider='xpivot')>500)
 THEN RAISE(ABORT,'budget') END;
 UPDATE users SET credits=credits-NEW.credits,frozen=frozen+NEW.credits
 WHERE id=NEW.user_id AND disabled=0 AND credits>=NEW.credits AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;

DROP TRIGGER lock_snapshot;
CREATE TRIGGER lock_snapshot BEFORE UPDATE OF id,user_id,request_key,fingerprint,resolution,duration,credits,
 input_rate_fen,output_rate_fen,input_seconds,estimated_input_seconds,output_seconds,estimated_model_cost_fen,
 estimated_cost_fen,reserved_cost_fen,cost_mode,overhead_bps,price_version,day,created,provider,model_id ON wan_jobs
 BEGIN SELECT RAISE(ABORT,'locked'); END;
