-- 0019: EVA API video-per-second catalog (54 models, 2026-12-27).
-- ALL enabled=0, EVA switches off, no key filled: nothing can generate
-- or charge. wan_quotes intentionally unchanged (EVA not quotable yet);
-- opening requires adapter/budget verification + Jordan confirmation.
-- Rebuild model_prices to allow provider='eva' (was happywan/xpivot
-- only). Data, wan_quotes view and version_price trigger preserved;
-- view recreated verbatim from 0017 (EVA rows stay unquotable).
DROP TRIGGER version_price;
ALTER TABLE model_prices RENAME TO model_prices_v18;
CREATE TABLE model_prices(model TEXT NOT NULL,resolution TEXT NOT NULL,duration INTEGER NOT NULL,
 credits INTEGER NOT NULL CHECK(credits>0),legacy_reserve_fen INTEGER NOT NULL CHECK(legacy_reserve_fen>0),
 input_rate_fen INTEGER NOT NULL DEFAULT 30 CHECK(input_rate_fen>0),
 output_rate_fen INTEGER NOT NULL DEFAULT 30 CHECK(output_rate_fen>0),
 estimated_input_seconds INTEGER NOT NULL DEFAULT 5 CHECK(estimated_input_seconds=5),
 overhead_bps INTEGER NOT NULL DEFAULT 2000 CHECK(overhead_bps>=0),
 price_version INTEGER NOT NULL DEFAULT 2,
 provider TEXT NOT NULL DEFAULT 'happywan' CHECK(provider IN ('happywan','xpivot','eva')),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 billing_type TEXT NOT NULL DEFAULT 'per_second' CHECK(billing_type IN ('per_second','per_request')),
 billing_currency TEXT NOT NULL DEFAULT 'CNY', unit_cost_minor INTEGER NOT NULL DEFAULT 0,
 fx_rate_bps INTEGER NOT NULL DEFAULT 10000, upstream_model_id TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(model,resolution,duration));
INSERT INTO model_prices SELECT * FROM model_prices_v18;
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
DROP TABLE model_prices_v18;
CREATE TRIGGER version_price AFTER UPDATE OF credits,input_rate_fen,output_rate_fen,overhead_bps ON model_prices BEGIN
 UPDATE model_prices SET price_version=OLD.price_version+1 WHERE model=NEW.model AND resolution=NEW.resolution AND duration=NEW.duration;
END;
-- Rebuild wan_jobs: expanded aspects + provider='eva' + 2-60s
-- (EVA per-second durations). Triggers/indexes/views preserved.
DROP VIEW wan_cost_check;
ALTER TABLE wan_jobs RENAME TO wan_jobs_v18;
CREATE TABLE wan_jobs(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,resolution TEXT NOT NULL CHECK(resolution IN ('480P','720P','1080P','2K','4K')),
 duration INTEGER NOT NULL CHECK(duration BETWEEN 2 AND 60),
 aspect TEXT NOT NULL DEFAULT '9:16' CHECK(aspect IN ('9:16','16:9','1:1','3:4','4:3','21:9','2:3','3:2','4:5','5:4','adaptive')),
 credits INTEGER NOT NULL CHECK(credits>0),
 input_rate_fen INTEGER,output_rate_fen INTEGER,input_seconds INTEGER NOT NULL DEFAULT 0 CHECK(input_seconds=0),
 estimated_input_seconds INTEGER,output_seconds INTEGER NOT NULL DEFAULT 5 CHECK(output_seconds BETWEEN 2 AND 60),
 actual_output_seconds INTEGER CHECK(actual_output_seconds>=0),
 estimated_model_cost_fen INTEGER,estimated_cost_fen INTEGER,reserved_cost_fen INTEGER NOT NULL CHECK(reserved_cost_fen>0),
 actual_cost_fen INTEGER CHECK(actual_cost_fen>=0),cost_status TEXT NOT NULL DEFAULT 'unconfirmed'
 CHECK((cost_status='unconfirmed' AND actual_cost_fen IS NULL) OR (cost_status='confirmed' AND actual_cost_fen IS NOT NULL)),
 cost_mode TEXT NOT NULL DEFAULT 'first_frame',overhead_bps INTEGER,price_version INTEGER NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()),day TEXT NOT NULL DEFAULT(date('now','+8 hours')),
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','polling','copying','unknown','completed','failed')),
 provider_id TEXT,next_poll INTEGER NOT NULL DEFAULT 0,asset_hash TEXT,asset_expiry INTEGER,
 result_url TEXT,reason TEXT,manual_ref TEXT, cost_ref TEXT,cost_reason TEXT,recheck_ref TEXT,review_until INTEGER, terminal_at INTEGER, video_expires_at INTEGER, input_removed_at INTEGER, video_removed_at INTEGER, cost_confirmed_at INTEGER, review_host TEXT, copy_started_at INTEGER, provider TEXT NOT NULL DEFAULT 'happywan'
 CHECK(provider IN ('happywan','xpivot','eva')), model_id TEXT NOT NULL DEFAULT 'happywan', billing_type TEXT NOT NULL DEFAULT 'per_second', billing_currency TEXT NOT NULL DEFAULT 'CNY', unit_cost_minor INTEGER NOT NULL DEFAULT 0, fx_rate_bps INTEGER NOT NULL DEFAULT 10000, upstream_model_id TEXT NOT NULL DEFAULT '', UNIQUE(user_id,request_key)
);
INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,input_rate_fen,output_rate_fen,input_seconds,estimated_input_seconds,output_seconds,actual_output_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,actual_cost_fen,cost_status,cost_mode,overhead_bps,price_version,created,day,state,provider_id,next_poll,asset_hash,asset_expiry,result_url,reason,manual_ref,cost_ref,cost_reason,recheck_ref,review_until,terminal_at,video_expires_at,input_removed_at,video_removed_at,cost_confirmed_at,review_host,copy_started_at,provider,model_id,billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id) SELECT id,user_id,request_key,fingerprint,resolution,duration,credits,input_rate_fen,output_rate_fen,input_seconds,estimated_input_seconds,output_seconds,actual_output_seconds,estimated_model_cost_fen,estimated_cost_fen,reserved_cost_fen,actual_cost_fen,cost_status,cost_mode,overhead_bps,price_version,created,day,state,provider_id,next_poll,asset_hash,asset_expiry,result_url,reason,manual_ref,cost_ref,cost_reason,recheck_ref,review_until,terminal_at,video_expires_at,input_removed_at,video_removed_at,cost_confirmed_at,review_host,copy_started_at,provider,model_id,billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id FROM wan_jobs_v18;
DROP TABLE wan_jobs_v18;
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
INSERT INTO model_prices(model,resolution,duration,credits,legacy_reserve_fen,
 input_rate_fen,output_rate_fen,estimated_input_seconds,overhead_bps,price_version,
 provider,enabled,billing_type,billing_currency,unit_cost_minor,fx_rate_bps,upstream_model_id)
 VALUES
('eva-seedance-2-6-second-line-l','720P',5,49,324,1,54,5,2000,1,'eva',0,'per_second','CNY',54,10000,'seedance-2-6-second-line-l'),
('eva-seedance-2-6-second-line-j','720P',5,47,312,1,52,5,2000,1,'eva',0,'per_second','CNY',52,10000,'seedance-2-6-second-line-j'),
('eva-seedance-2-6-second-line-v','720P',5,38,252,1,42,5,2000,1,'eva',0,'per_second','CNY',42,10000,'seedance-2-6-second-line-v'),
('eva-seedance-2-6-flash-second-line-js','720P',5,21,139,1,23,5,2000,1,'eva',0,'per_second','CNY',23,10000,'seedance-2-6-flash-second-line-js'),
('eva-seedance-2-6-flash-second-line-l','720P',5,18,114,1,19,5,2000,1,'eva',0,'per_second','CNY',19,10000,'seedance-2-6-flash-second-line-l'),
('eva-seedance-2-6-flash-second-line-j','720P',5,12,78,1,13,5,2000,1,'eva',0,'per_second','CNY',13,10000,'seedance-2-6-flash-second-line-j'),
('eva-seedance-2-6-flash-second-line-v','720P',5,14,90,1,15,5,2000,1,'eva',0,'per_second','CNY',15,10000,'seedance-2-6-flash-second-line-v'),
('eva-seedance-2-5-second-line-v','720P',5,39,258,1,43,5,2000,1,'eva',0,'per_second','CNY',43,10000,'seedance-2-5-second-line-v'),
('eva-seedance-2-5-second-line-l','720P',5,42,277,1,46,5,2000,1,'eva',0,'per_second','CNY',46,10000,'seedance-2-5-second-line-l'),
('eva-seedance-2-5-second-line-j','720P',5,37,246,1,41,5,2000,1,'eva',0,'per_second','CNY',41,10000,'seedance-2-5-second-line-j'),
('eva-seedance-2-5-second-line-js','720P',5,41,269,1,45,5,2000,1,'eva',0,'per_second','CNY',45,10000,'seedance-2-5-second-line-js'),
('eva-seedance-2-5-second-line-l-draft','480P',5,25,162,1,27,5,2000,1,'eva',0,'per_second','CNY',27,10000,'seedance-2-5-second-line-l-draft'),
('eva-seedance-2-5-flash-second-line-v','720P',5,34,222,1,37,5,2000,1,'eva',0,'per_second','CNY',37,10000,'seedance-2-5-flash-second-line-v'),
('eva-seedance-2-5-flash-second-line-j','720P',5,24,156,1,26,5,2000,1,'eva',0,'per_second','CNY',26,10000,'seedance-2-5-flash-second-line-j'),
('eva-seedance-2-5-flash-second-line-l','480P',5,14,87,1,14,5,2000,1,'eva',0,'per_second','CNY',14,10000,'seedance-2-5-flash-second-line-l'),
('eva-seedance-2-5-flash-second-line-js','720P',5,36,235,1,39,5,2000,1,'eva',0,'per_second','CNY',39,10000,'seedance-2-5-flash-second-line-js'),
('eva-seedance-2-0-second-line-j','720P',5,29,192,1,32,5,2000,1,'eva',0,'per_second','CNY',32,10000,'seedance-2-0-second-line-j'),
('eva-seedance-2-0-second-line-l','720P',5,24,156,1,26,5,2000,1,'eva',0,'per_second','CNY',26,10000,'seedance-2-0-second-line-l'),
('eva-seedance-2-0-second-line-v','720P',5,29,192,1,32,5,2000,1,'eva',0,'per_second','CNY',32,10000,'seedance-2-0-second-line-v'),
('eva-seedance-2-0-fast-second-line-l','720P',5,14,90,1,15,5,2000,1,'eva',0,'per_second','CNY',15,10000,'seedance-2-0-fast-second-line-l'),
('eva-seedance-2-0-fast-second-line-j','720P',5,13,85,1,14,5,2000,1,'eva',0,'per_second','CNY',14,10000,'seedance-2-0-fast-second-line-j'),
('eva-seedance-2-0-fast-second-line-v','720P',5,19,126,1,21,5,2000,1,'eva',0,'per_second','CNY',21,10000,'seedance-2-0-fast-second-line-v'),
('eva-seedance-2-0-mini-second-line-l','720P',5,11,72,1,12,5,2000,1,'eva',0,'per_second','CNY',12,10000,'seedance-2-0-mini-second-line-l'),
('eva-seedance-2-0-mini-second-line-v','720P',5,15,96,1,16,5,2000,1,'eva',0,'per_second','CNY',16,10000,'seedance-2-0-mini-second-line-v'),
('eva-seedance-2-0-mini-second-special','720P',5,9,60,1,10,5,2000,1,'eva',0,'per_second','CNY',10,10000,'seedance-2-0-mini-second-special'),
('eva-muse-video-2','720P',5,8,48,1,8,5,2000,1,'eva',0,'per_second','CNY',8,10000,'muse-video-2'),
('eva-muse-video-v2-720p','720P',5,6,36,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'muse-video-v2-720p'),
('eva-muse-video-v2-1080p','1080P',5,6,36,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'muse-video-v2-1080p'),
('eva-muse-video-2-0-l','720P',5,6,36,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'muse-video-2.0-L'),
('eva-muse-video-2-0-edit-l','720P',5,6,36,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'muse-video-2.0-edit-L'),
('eva-muse-video-2-0-extend-l','720P',5,6,36,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'muse-video-2.0-extend-L'),
('eva-muse-video-2-0','720P',5,6,36,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'muse-video-2.0'),
('eva-h3-full','720P',5,9,54,1,9,5,2000,1,'eva',0,'per_second','CNY',9,10000,'H3满血版'),
('eva-h3-video-prism','720P',5,6,38,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'h3-video-prism'),
('eva-h3-video-frames','720P',5,6,38,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'h3-video-frames'),
('eva-h3-video-flex','720P',5,7,43,1,7,5,2000,1,'eva',0,'per_second','CNY',7,10000,'h3-video-flex'),
('eva-h3-video','720P',5,6,38,1,6,5,2000,1,'eva',0,'per_second','CNY',6,10000,'h3-video'),
('eva-happywan-prime','720P',5,44,288,1,48,5,2000,1,'eva',0,'per_second','CNY',48,10000,'happywan-prime'),
('eva-happywan','720P',5,23,150,1,25,5,2000,1,'eva',0,'per_second','CNY',25,10000,'happywan'),
('eva-happywan-second-line-j','720P',5,23,150,1,25,5,2000,1,'eva',0,'per_second','CNY',25,10000,'happywan-second-line-j'),
('eva-happywan-nv','720P',5,22,143,1,24,5,2000,1,'eva',0,'per_second','CNY',24,10000,'happywan-nv'),
('eva-wan3-0-video-prime','720P',5,72,477,1,79,5,2000,1,'eva',0,'per_second','CNY',79,10000,'wan3.0-video-prime'),
('eva-wan3-0-video','720P',5,36,239,1,40,5,2000,1,'eva',0,'per_second','CNY',40,10000,'wan3.0-video'),
('eva-grok-imagine-video','720P',5,7,43,1,7,5,2000,1,'eva',0,'per_second','CNY',7,10000,'grok-imagine-video'),
('eva-grok-imagine-video-1-5','720P',5,9,54,1,9,5,2000,1,'eva',0,'per_second','CNY',9,10000,'grok-imagine-video-1.5'),
('eva-grok-imagine-video-1-5-xai','720P',5,12,78,1,13,5,2000,1,'eva',0,'per_second','CNY',13,10000,'grok-imagine-video-1.5-xai'),
('eva-grok-imagine-video-1-5-lite','720P',5,8,48,1,8,5,2000,1,'eva',0,'per_second','CNY',8,10000,'grok-imagine-video-1.5-lite'),
('eva-kling-4-5-second-line-l','480P',5,20,132,1,22,5,2000,1,'eva',0,'per_second','CNY',22,10000,'kling-4-5-second-line-l'),
('eva-kling-4-5-preview-a','480P',5,15,96,1,16,5,2000,1,'eva',0,'per_second','CNY',16,10000,'kling-4.5-preview-A'),
('eva-kling-4-5-preview','480P',5,25,162,1,27,5,2000,1,'eva',0,'per_second','CNY',27,10000,'kling-4.5-preview'),
('eva-pixverse-v7','720P',5,17,108,1,18,5,2000,1,'eva',0,'per_second','CNY',18,10000,'pixverse-v7'),
('eva-magi-2','1080P',5,22,144,1,24,5,2000,1,'eva',0,'per_second','CNY',24,10000,'magi-2'),
('eva-video-recast','720P',5,63,420,1,70,5,2000,1,'eva',0,'per_second','CNY',70,10000,'video-recast'),
('eva-video-recast-lite','720P',5,50,330,1,55,5,2000,1,'eva',0,'per_second','CNY',55,10000,'video-recast-lite')
 ON CONFLICT(model,resolution,duration) DO UPDATE SET
  credits=excluded.credits,legacy_reserve_fen=excluded.legacy_reserve_fen,
  output_rate_fen=excluded.output_rate_fen,provider='eva',enabled=0,
  billing_type='per_second',billing_currency='CNY',
  unit_cost_minor=excluded.unit_cost_minor,upstream_model_id=excluded.upstream_model_id;
