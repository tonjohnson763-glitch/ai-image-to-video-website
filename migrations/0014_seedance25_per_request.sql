-- Seedance 2.5 per-request via XuanShu (verified 2026-12-27):
-- 480P $2.5/request, 720P $5/request, charged to USD balance x1.
-- Conservative FX 1 USD = CNY 7.5, +20% reserve, sale 450/900 credits.
-- Initial state CLOSED: enabled=0, code switches XPIVOT25_* off, budget 0.
-- Per-request cost is NOT multiplied by seconds.
ALTER TABLE model_prices ADD COLUMN billing_type TEXT NOT NULL DEFAULT 'per_second'
 CHECK(billing_type IN ('per_second','per_request'));
ALTER TABLE model_prices ADD COLUMN billing_currency TEXT NOT NULL DEFAULT 'CNY';
ALTER TABLE model_prices ADD COLUMN unit_cost_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE model_prices ADD COLUMN fx_rate_bps INTEGER NOT NULL DEFAULT 10000;
ALTER TABLE model_prices ADD COLUMN upstream_model_id TEXT NOT NULL DEFAULT '';
-- Order snapshot: billing terms frozen at order time, immune to price edits.
ALTER TABLE wan_jobs ADD COLUMN billing_type TEXT NOT NULL DEFAULT 'per_second';
ALTER TABLE wan_jobs ADD COLUMN billing_currency TEXT NOT NULL DEFAULT 'CNY';
ALTER TABLE wan_jobs ADD COLUMN unit_cost_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wan_jobs ADD COLUMN fx_rate_bps INTEGER NOT NULL DEFAULT 10000;
ALTER TABLE wan_jobs ADD COLUMN upstream_model_id TEXT NOT NULL DEFAULT '';

INSERT INTO model_prices(model,resolution,duration,credits,legacy_reserve_fen,
 input_rate_fen,output_rate_fen,estimated_input_seconds,overhead_bps,price_version,
 provider,enabled,billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id)
 VALUES('xpivot-seedance25-480','480P',5,450,2250,1,375,5,2000,1,'xpivot',0,'per_request','USD',250,75000,'seedance-2.5-480p'),
       ('xpivot-seedance25-720','720P',5,900,4500,1,750,5,2000,1,'xpivot',0,'per_request','USD',500,75000,'seedance-2.5-720p')
 ON CONFLICT(model,resolution,duration) DO UPDATE SET
  credits=excluded.credits,legacy_reserve_fen=excluded.legacy_reserve_fen,
  input_rate_fen=excluded.input_rate_fen,output_rate_fen=excluded.output_rate_fen,
  estimated_input_seconds=excluded.estimated_input_seconds,
  overhead_bps=excluded.overhead_bps,price_version=excluded.price_version,
  provider=excluded.provider,enabled=0,billing_type=excluded.billing_type,
  billing_currency=excluded.billing_currency,unit_cost_minor=excluded.unit_cost_minor,
  fx_rate_bps=excluded.fx_rate_bps,upstream_model_id=excluded.upstream_model_id;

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
      OR (model='xpivot-seedance25-720' AND provider='xpivot' AND resolution='720P')));

-- Persistent per-round control (E-7.8.2): survives restarts, day rollover
-- and env changes. One 2.5 request per round by default; starting a new
-- round is a deliberate admin DB act after review (reset consumed), never
-- an env/config side effect. Failed/unknown orders keep their slot.
CREATE TABLE xpivot25_round(
 id INTEGER PRIMARY KEY CHECK(id=1),
 max_requests INTEGER NOT NULL DEFAULT 1 CHECK(max_requests>=0),
 consumed INTEGER NOT NULL DEFAULT 0 CHECK(consumed>=0));
INSERT INTO xpivot25_round(id,max_requests,consumed) VALUES(1,1,0);

-- Reserve trigger: site budget is UNIFIED cumulative across every model
-- (2.5 included, no exemption): sum of max(reserved,actual) for the day
-- must stay <= 3000 fen. 2.5 additionally keeps its per-request reserve
-- cap, the authorized cumulative 6750 fen hard cap, and the persistent
-- round claim below. The xpivot 2.0 ¥5/day cap stays scoped to 2.0 only.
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
        WHEN NEW.model_id='xpivot-seedance25-720' THEN 4500
        WHEN NEW.model_id='xpivot-seedance25-480' THEN 2250
        WHEN NEW.provider='xpivot' THEN 400 ELSE 800 END
 -- Unified site cumulative budget: ALL models incl. 2.5, any state
 -- (failed/unknown keep occupying budget; no refund-based reuse).
 OR (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
     FROM wan_jobs WHERE day=NEW.day)>3000
 OR (NEW.model_id IN ('xpivot-seedance25-480','xpivot-seedance25-720') AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day
      AND model_id IN ('xpivot-seedance25-480','xpivot-seedance25-720'))>6750)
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
