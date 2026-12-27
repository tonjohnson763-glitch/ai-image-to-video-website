-- 0018: Seedance 2.5 duration 4-30s (any whole second) + expanded
-- aspect ratios, per-request price UNCHANGED (duration=5 price row stays
-- the canonical quote key). Rebuild wan_jobs to relax the legacy
-- CHECK(duration=5) / CHECK(resolution IN ('480P','720P')) /
-- CHECK(output_seconds=5) and add aspect. All rows, triggers and
-- indexes preserved; generation switches stay OFF, prices enabled=0.
-- Budget caps unchanged (2.5 cumulative 600 fen, site 3000).
DROP VIEW wan_cost_check;
ALTER TABLE wan_jobs RENAME TO wan_jobs_v17;
CREATE TABLE wan_jobs(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,resolution TEXT NOT NULL CHECK(resolution IN ('480P','720P','1080P','2K','4K')),
 duration INTEGER NOT NULL CHECK(duration BETWEEN 4 AND 30),
 aspect TEXT NOT NULL DEFAULT '9:16' CHECK(aspect IN ('9:16','16:9','1:1','3:4','4:3','21:9','adaptive')),
 credits INTEGER NOT NULL CHECK(credits>0),
 input_rate_fen INTEGER,output_rate_fen INTEGER,input_seconds INTEGER NOT NULL DEFAULT 0 CHECK(input_seconds=0),
 estimated_input_seconds INTEGER,output_seconds INTEGER NOT NULL DEFAULT 5 CHECK(output_seconds BETWEEN 4 AND 30),
 actual_output_seconds INTEGER CHECK(actual_output_seconds>=0),
 estimated_model_cost_fen INTEGER,estimated_cost_fen INTEGER,reserved_cost_fen INTEGER NOT NULL CHECK(reserved_cost_fen>0),
 actual_cost_fen INTEGER CHECK(actual_cost_fen>=0),cost_status TEXT NOT NULL DEFAULT 'unconfirmed'
 CHECK((cost_status='unconfirmed' AND actual_cost_fen IS NULL) OR (cost_status='confirmed' AND actual_cost_fen IS NOT NULL)),
 cost_mode TEXT NOT NULL DEFAULT 'first_frame',overhead_bps INTEGER,price_version INTEGER NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()),day TEXT NOT NULL DEFAULT(date('now','+8 hours')),
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','polling','copying','unknown','completed','failed')),
 provider_id TEXT,next_poll INTEGER NOT NULL DEFAULT 0,asset_hash TEXT,asset_expiry INTEGER,
 result_url TEXT,reason TEXT,manual_ref TEXT, cost_ref TEXT,cost_reason TEXT,recheck_ref TEXT,review_until INTEGER, terminal_at INTEGER, video_expires_at INTEGER, input_removed_at INTEGER, video_removed_at INTEGER, cost_confirmed_at INTEGER, review_host TEXT, copy_started_at INTEGER, provider TEXT NOT NULL DEFAULT 'happywan'
 CHECK(provider IN ('happywan','xpivot')), model_id TEXT NOT NULL DEFAULT 'happywan', billing_type TEXT NOT NULL DEFAULT 'per_second', billing_currency TEXT NOT NULL DEFAULT 'CNY', unit_cost_minor INTEGER NOT NULL DEFAULT 0, fx_rate_bps INTEGER NOT NULL DEFAULT 10000, upstream_model_id TEXT NOT NULL DEFAULT '', UNIQUE(user_id,request_key)
);
INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,input_rate_fen,output_rate_fen,input_seconds,estimated_input_seconds,output_seconds,actual_output_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,actual_cost_fen,cost_status,cost_mode,overhead_bps,price_version,created,day,state,provider_id,next_poll,asset_hash,asset_expiry,result_url,reason,manual_ref,cost_ref,cost_reason,recheck_ref,review_until,terminal_at,video_expires_at,input_removed_at,video_removed_at,cost_confirmed_at,review_host,copy_started_at,provider,model_id,billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id) SELECT id,user_id,request_key,fingerprint,resolution,duration,credits,input_rate_fen,output_rate_fen,input_seconds,estimated_input_seconds,output_seconds,actual_output_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,actual_cost_fen,cost_status,cost_mode,overhead_bps,price_version,created,day,state,provider_id,next_poll,asset_hash,asset_expiry,result_url,reason,manual_ref,cost_ref,cost_reason,recheck_ref,review_until,terminal_at,video_expires_at,input_removed_at,video_removed_at,cost_confirmed_at,review_host,copy_started_at,provider,model_id,billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id FROM wan_jobs_v17;
DROP TABLE wan_jobs_v17;
CREATE TRIGGER copy_clock AFTER UPDATE OF state ON wan_jobs WHEN NEW.state='copying' BEGIN
 UPDATE wan_jobs SET copy_started_at=unixepoch() WHERE id=NEW.id;
END;
CREATE TRIGGER cost_audit AFTER UPDATE OF cost_status ON wan_jobs BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,job_id,amount,reason)
 VALUES(NEW.cost_ref,'confirm_cost_fen',NEW.user_id,NEW.id,NEW.actual_cost_fen,NEW.cost_reason);
END;
CREATE TRIGGER cost_clock AFTER UPDATE OF cost_status ON wan_jobs WHEN NEW.cost_status='confirmed' BEGIN
 UPDATE wan_jobs SET cost_confirmed_at=unixepoch() WHERE id=NEW.id;
END;
CREATE TRIGGER cost_once BEFORE UPDATE OF actual_cost_fen,actual_output_seconds,cost_status,cost_ref,cost_reason ON wan_jobs
 WHEN OLD.cost_status='confirmed' OR NEW.cost_ref IS NULL OR NEW.cost_status<>'confirmed'
 BEGIN SELECT RAISE(ABORT,'cost locked'); END;
CREATE TRIGGER delivery_clock AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 UPDATE wan_jobs SET terminal_at=unixepoch(),video_expires_at=CASE WHEN NEW.state='completed' THEN unixepoch()+604800 END WHERE id=NEW.id;
END;
CREATE TRIGGER finish AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 SELECT CASE WHEN NEW.state='failed' AND NEW.manual_ref IS NULL AND NOT
 ((OLD.state='queued' AND NEW.reason='not_submitted') OR (OLD.state='polling' AND NEW.reason='provider_failed'))
 THEN RAISE(ABORT,'review required') END;
 UPDATE users SET frozen=frozen-OLD.credits,
 credits=credits+CASE WHEN NEW.state='failed' THEN OLD.credits ELSE 0 END WHERE id=OLD.user_id;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing user') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
 VALUES(OLD.user_id,OLD.id,CASE WHEN NEW.state='failed' THEN 'refund' ELSE 'settle' END,OLD.credits,NEW.reason);
 INSERT INTO admin_audit(request_id,action,user_id,job_id,amount,reason)
 SELECT NEW.manual_ref,'refund',NEW.user_id,NEW.id,NEW.credits,NEW.reason WHERE NEW.manual_ref IS NOT NULL;
END;
CREATE TRIGGER health_failure AFTER UPDATE OF state ON wan_jobs
 WHEN NEW.provider='happywan'
 AND ((NEW.state='failed' AND NEW.reason='provider_failed' AND NEW.manual_ref IS NULL)
 OR (NEW.state='unknown' AND OLD.state IN ('sending','polling'))) BEGIN
 UPDATE wan_health SET failures=failures+1,paused=CASE WHEN failures>=2 THEN 1 ELSE paused END WHERE id=1;
END;
CREATE TRIGGER health_success AFTER UPDATE OF state ON wan_jobs
 WHEN NEW.provider='happywan' AND NEW.state='copying' BEGIN
 UPDATE wan_health SET failures=0 WHERE id=1;
END;
CREATE TRIGGER job_keep BEFORE DELETE ON wan_jobs BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER provider_id_lock BEFORE UPDATE OF provider_id ON wan_jobs
 WHEN OLD.provider_id IS NOT NULL OR OLD.state<>'sending'
 BEGIN SELECT RAISE(ABORT,'provider locked'); END;
CREATE TRIGGER recheck_audit AFTER UPDATE OF state ON wan_jobs WHEN OLD.state='unknown' AND NEW.state IN ('polling','copying') BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,job_id,reason)
 VALUES(NEW.recheck_ref,'recheck',NEW.user_id,NEW.id,NEW.reason);
END;
CREATE TRIGGER retry_copy_audit AFTER UPDATE OF recheck_ref ON wan_jobs
 WHEN OLD.state='copying' AND NEW.state='copying' BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,job_id,reason)
 VALUES(NEW.recheck_ref,'recheck',NEW.user_id,NEW.id,NEW.reason);
END;
CREATE TRIGGER transition BEFORE UPDATE OF state ON wan_jobs WHEN NOT (
 (OLD.state='queued' AND NEW.state IN ('sending','failed','unknown')) OR
 (OLD.state='sending' AND NEW.state IN ('polling','unknown','failed')) OR
 (OLD.state='polling' AND NEW.state IN ('copying','failed','unknown')) OR
 (OLD.state='copying' AND NEW.state IN ('completed','failed','unknown')) OR
 (OLD.state='unknown' AND (NEW.state='failed' OR
  (NEW.recheck_ref IS NOT NULL AND NEW.provider_id IS NOT NULL AND
    ((NEW.state='polling' AND OLD.result_url IS NULL) OR (NEW.state='copying' AND OLD.result_url IS NOT NULL))))))
 BEGIN SELECT RAISE(ABORT,'locked'); END;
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
CREATE INDEX input_expiry ON wan_jobs(terminal_at) WHERE input_removed_at IS NULL;
CREATE UNIQUE INDEX provider_task_unique ON wan_jobs(provider,provider_id)
 WHERE provider_id IS NOT NULL;
CREATE INDEX video_expiry ON wan_jobs(video_expires_at) WHERE video_removed_at IS NULL;
CREATE INDEX wan_day ON wan_jobs(day);
CREATE INDEX wan_pending ON wan_jobs(state,created);
CREATE TRIGGER lock_snapshot BEFORE UPDATE OF id,user_id,request_key,fingerprint,resolution,duration,aspect,credits,
 input_rate_fen,output_rate_fen,input_seconds,estimated_input_seconds,output_seconds,estimated_model_cost_fen,
 estimated_cost_fen,reserved_cost_fen,cost_mode,overhead_bps,price_version,day,created,provider,model_id ON wan_jobs
 BEGIN SELECT RAISE(ABORT,'locked'); END;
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
CREATE VIEW wan_cost_check AS SELECT id,day,reserved_cost_fen,actual_cost_fen,cost_confirmed_at,
 actual_cost_fen-reserved_cost_fen AS delta_fen,
 max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen)) AS budget_fen FROM wan_jobs;
UPDATE xpivot25_round SET max_requests=0 WHERE id=1 AND consumed=0;
