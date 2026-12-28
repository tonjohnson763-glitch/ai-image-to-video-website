-- 0025 expand-P0 (GPT first-success review 2026-12-28): spec-level
-- whitelist + per-model test limits + per-business budgets, claimed
-- in the SAME transaction as the order freeze (reserve trigger for
-- video, eva_calls trigger for image/language). EVA actuals verified:
-- Muse2 ¥0.40, balance ¥19.51, H3 two rejects not charged.
CREATE TABLE IF NOT EXISTS eva_test_limits(
 model_id TEXT PRIMARY KEY,business TEXT NOT NULL,
 resolution TEXT,aspect TEXT,duration INTEGER,
 max_requests INTEGER NOT NULL CHECK(max_requests>0),
 consumed_requests INTEGER NOT NULL DEFAULT 0 CHECK(consumed_requests>=0),
 budget_fen INTEGER NOT NULL CHECK(budget_fen>0),
 consumed_fen INTEGER NOT NULL DEFAULT 0 CHECK(consumed_fen>=0),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)));
-- Verified spec (enabled, round cap) + 4 test candidates (enabled=0,
-- exactly 1 request each once Jordan/GPT enable the row).
INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-muse-video-2','video','720P','9:16',5,20,1,960,48,1),
 ('eva-req-seedance-2-5-request-line-p','video','720P','9:16',5,1,0,576,0,0),
 ('eva-req-seedance-2-6-request-line-p','video','720P','9:16',5,1,0,576,0,0),
 ('eva-happywan','video','480P','9:16',4,1,0,68,0,0),
 ('eva-kling-4-5-preview-a','video','480P','9:16',3,1,0,58,0,0),
 ('eva-img-gemini-2.5-flash-image','image',NULL,'9:16',NULL,20,1,200,4,1),
 ('eva-llm-codex-auto-review-ultrafast','llm',NULL,NULL,NULL,50,1,100,1,1);
CREATE TABLE IF NOT EXISTS eva_business_budget(
 business TEXT PRIMARY KEY,budget_fen INTEGER NOT NULL CHECK(budget_fen>0),
 max_requests INTEGER NOT NULL CHECK(max_requests>0),
 consumed_fen INTEGER NOT NULL DEFAULT 0,consumed_requests INTEGER NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO eva_business_budget
 SELECT 'video',1500,80,coalesce(sum(reserved_cost_fen),0),count(*)
 FROM wan_jobs WHERE provider='eva';
INSERT OR IGNORE INTO eva_business_budget VALUES('image',300,20,4,1),('llm',200,50,1,1);
CREATE TABLE IF NOT EXISTS eva_calls(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL,business TEXT NOT NULL,
 model_id TEXT NOT NULL,idempotency_key TEXT NOT NULL,
 resolution TEXT,aspect TEXT,duration INTEGER,
 credits REAL NOT NULL,reserved_cost_fen INTEGER NOT NULL,
 actual_cost_fen INTEGER,cost_status TEXT NOT NULL DEFAULT 'unconfirmed'
  CHECK(cost_status IN ('unconfirmed','confirmed')),
 prompt_tokens INTEGER,completion_tokens INTEGER,total_tokens INTEGER,
 state TEXT NOT NULL DEFAULT 'charged',created_at TEXT,updated_at TEXT,
 UNIQUE(user_id,business,idempotency_key));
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
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
  VALUES(NEW.user_id,NEW.id,'remove',NEW.credits,NEW.model_id);
END;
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
 UPDATE eva_test_limits SET consumed_requests=consumed_requests+1,
  consumed_fen=consumed_fen+NEW.reserved_cost_fen
  WHERE model_id=NEW.model_id AND business='video' AND enabled=1
   AND resolution=NEW.resolution AND aspect=NEW.aspect AND duration=NEW.duration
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
