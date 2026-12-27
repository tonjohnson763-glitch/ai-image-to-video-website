-- XuanShu independent health: consecutive failures pause only xpivot,
-- never happywan, and never auto-switch suppliers. Resume is an audited
-- admin action (xpivot-resume) mirroring wan_resumes.
CREATE TABLE xpivot_health(id INTEGER PRIMARY KEY CHECK(id=1),
 failures INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0,
 pause_version INTEGER NOT NULL DEFAULT 0);
INSERT INTO xpivot_health(id) VALUES(1);
CREATE TRIGGER xpivot_pause_counter AFTER UPDATE OF paused ON xpivot_health
 WHEN OLD.paused=0 AND NEW.paused=1 BEGIN
 UPDATE xpivot_health SET pause_version=pause_version+1 WHERE id=1;
END;
CREATE TABLE xpivot_resumes(request_id TEXT PRIMARY KEY,version INTEGER NOT NULL UNIQUE,reason TEXT NOT NULL);
CREATE TRIGGER xpivot_resume_review AFTER INSERT ON xpivot_resumes BEGIN
 UPDATE xpivot_health SET paused=0,failures=0 WHERE id=1 AND paused=1 AND pause_version=NEW.version;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'stale approval') END;
 INSERT INTO admin_audit(request_id,action,user_id,reason) VALUES(NEW.request_id,'resume','model:xpivot',NEW.reason);
END;

-- Scope the existing health triggers to happywan only: an xpivot failure
-- must not pause happywan (and vice versa below).
DROP TRIGGER health_failure;
CREATE TRIGGER health_failure AFTER UPDATE OF state ON wan_jobs
 WHEN NEW.provider='happywan'
 AND ((NEW.state='failed' AND NEW.reason='provider_failed' AND NEW.manual_ref IS NULL)
 OR (NEW.state='unknown' AND OLD.state IN ('sending','polling'))) BEGIN
 UPDATE wan_health SET failures=failures+1,paused=CASE WHEN failures>=2 THEN 1 ELSE paused END WHERE id=1;
END;
DROP TRIGGER health_success;
CREATE TRIGGER health_success AFTER UPDATE OF state ON wan_jobs
 WHEN NEW.provider='happywan' AND NEW.state='copying' BEGIN
 UPDATE wan_health SET failures=0 WHERE id=1;
END;

-- Two consecutive xpivot failures pause xpivot only.
CREATE TRIGGER xpivot_health_failure AFTER UPDATE OF state ON wan_jobs
 WHEN NEW.provider='xpivot'
 AND ((NEW.state='failed' AND NEW.reason='provider_failed' AND NEW.manual_ref IS NULL)
 OR (NEW.state='unknown' AND OLD.state IN ('sending','polling'))) BEGIN
 UPDATE xpivot_health SET failures=failures+1,
  paused=CASE WHEN failures+1>=2 THEN 1 ELSE paused END WHERE id=1;
END;
CREATE TRIGGER xpivot_health_success AFTER UPDATE OF state ON wan_jobs
 WHEN NEW.provider='xpivot' AND NEW.state='copying' BEGIN
 UPDATE xpivot_health SET failures=0 WHERE id=1;
END;

-- Reserve additionally rejects new xpivot orders while xpivot is paused.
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
 SELECT CASE WHEN NEW.provider='xpivot' AND (SELECT paused FROM xpivot_health WHERE id=1)=1
 THEN RAISE(ABORT,'paused') END;
 SELECT CASE WHEN (SELECT count(*) FROM wan_jobs WHERE state NOT IN ('failed','completed'))>2
 OR (SELECT count(*) FROM wan_jobs WHERE user_id=NEW.user_id AND state NOT IN ('failed','completed'))>1
 OR (NEW.provider='xpivot' AND
     (SELECT count(*) FROM wan_jobs WHERE provider='xpivot' AND state NOT IN ('failed','completed'))>1)
 THEN RAISE(ABORT,'concurrency') END;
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

-- Provider task ids are only unique per provider: the same upstream id
-- may legitimately exist for happywan and xpivot. (0009 no longer puts a
-- global UNIQUE on provider_id; this composite index replaces it.)
CREATE UNIQUE INDEX provider_task_unique ON wan_jobs(provider,provider_id)
 WHERE provider_id IS NOT NULL;
