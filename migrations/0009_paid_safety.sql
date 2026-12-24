-- Upgrade 0008 in place. Preserve all ledger rows, existing holds and historical reservations.
ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1));
ALTER TABLE redemption_codes ADD COLUMN tail TEXT;
CREATE TABLE redemption_ip_limits(ip_hash TEXT PRIMARY KEY, minute INTEGER NOT NULL, attempts INTEGER NOT NULL);
ALTER TABLE credit_ledger ADD COLUMN reason TEXT;
CREATE UNIQUE INDEX adjustment_once ON credit_ledger(ref) WHERE kind IN ('grant','remove');
CREATE TABLE admin_audit(
 request_id TEXT PRIMARY KEY, action TEXT NOT NULL, user_id TEXT NOT NULL, job_id TEXT,
 amount INTEGER, reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 actor TEXT NOT NULL DEFAULT 'admin', created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TRIGGER audit_lock BEFORE UPDATE ON admin_audit BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER audit_keep BEFORE DELETE ON admin_audit BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER adjustment_audit AFTER INSERT ON credit_ledger WHEN NEW.kind IN ('grant','remove') BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,amount,reason)
 VALUES(NEW.ref,NEW.kind,NEW.user_id,NEW.amount,NEW.reason);
END;
CREATE TRIGGER redemption_active BEFORE UPDATE OF used_by ON redemption_codes BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.used_by AND disabled=0 AND email_verified_at IS NOT NULL)
 THEN RAISE(ABORT,'inactive') END;
END;
CREATE VIEW credit_check AS
 SELECT u.id,u.credits,u.frozen,
 coalesce(sum(CASE WHEN l.kind IN ('grant','opening','redeem','refund') THEN l.amount
 WHEN l.kind IN ('hold','remove') THEN -l.amount ELSE 0 END),0) AS ledger_available,
 coalesce(sum(CASE WHEN l.kind='hold' THEN l.amount WHEN l.kind IN ('settle','refund') THEN -l.amount ELSE 0 END),0) AS ledger_frozen
 FROM users u LEFT JOIN credit_ledger l ON u.id=l.user_id GROUP BY u.id;

ALTER TABLE model_prices RENAME COLUMN cost_fen TO legacy_reserve_fen;
ALTER TABLE model_prices ADD COLUMN input_rate_fen INTEGER NOT NULL DEFAULT 30 CHECK(input_rate_fen>0);
ALTER TABLE model_prices ADD COLUMN output_rate_fen INTEGER NOT NULL DEFAULT 30 CHECK(output_rate_fen>0);
ALTER TABLE model_prices ADD COLUMN estimated_input_seconds INTEGER NOT NULL DEFAULT 5 CHECK(estimated_input_seconds=5);
ALTER TABLE model_prices ADD COLUMN overhead_bps INTEGER NOT NULL DEFAULT 2000 CHECK(overhead_bps>=0);
ALTER TABLE model_prices ADD COLUMN price_version INTEGER NOT NULL DEFAULT 2;
UPDATE model_prices SET input_rate_fen=60,output_rate_fen=60 WHERE resolution='720P';
CREATE TRIGGER version_price AFTER UPDATE OF credits,input_rate_fen,output_rate_fen,overhead_bps ON model_prices BEGIN
 UPDATE model_prices SET price_version=OLD.price_version+1 WHERE model=NEW.model AND resolution=NEW.resolution AND duration=NEW.duration;
END;
CREATE VIEW wan_quotes AS
 SELECT *, (estimated_model_cost_fen*(10000+overhead_bps)+9999)/10000 AS estimated_cost_fen FROM
 (SELECT *,input_rate_fen*estimated_input_seconds+output_rate_fen*duration AS estimated_model_cost_fen
 FROM model_prices WHERE model='happywan' AND duration=5 AND resolution IN ('480P','720P'));

DROP TRIGGER reserve;
DROP TRIGGER lock_snapshot;
DROP TRIGGER finish;
ALTER TABLE wan_jobs RENAME TO wan_jobs_v1;
CREATE TABLE wan_jobs(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,resolution TEXT NOT NULL CHECK(resolution IN ('480P','720P')),
 duration INTEGER NOT NULL CHECK(duration=5),credits INTEGER NOT NULL CHECK(credits>0),
 input_rate_fen INTEGER,output_rate_fen INTEGER,input_seconds INTEGER NOT NULL DEFAULT 0 CHECK(input_seconds=0),
 estimated_input_seconds INTEGER,output_seconds INTEGER NOT NULL DEFAULT 5 CHECK(output_seconds=5),
 actual_output_seconds INTEGER CHECK(actual_output_seconds>=0),
 estimated_model_cost_fen INTEGER,estimated_cost_fen INTEGER,reserved_cost_fen INTEGER NOT NULL CHECK(reserved_cost_fen>0),
 actual_cost_fen INTEGER CHECK(actual_cost_fen>=0),cost_status TEXT NOT NULL DEFAULT 'unconfirmed'
 CHECK((cost_status='unconfirmed' AND actual_cost_fen IS NULL) OR (cost_status='confirmed' AND actual_cost_fen IS NOT NULL)),
 cost_mode TEXT NOT NULL DEFAULT 'first_frame',overhead_bps INTEGER,price_version INTEGER NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()),day TEXT NOT NULL DEFAULT(date('now','+8 hours')),
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','polling','copying','unknown','completed','failed')),
 provider_id TEXT UNIQUE,next_poll INTEGER NOT NULL DEFAULT 0,asset_hash TEXT,asset_expiry INTEGER,
 result_url TEXT,reason TEXT,manual_ref TEXT, cost_ref TEXT,cost_reason TEXT,recheck_ref TEXT,review_until INTEGER, UNIQUE(user_id,request_key)
);
INSERT INTO wan_jobs(id,user_id,request_key,fingerprint,resolution,duration,credits,reserved_cost_fen,
 created,day,state,provider_id,next_poll,cost_mode,price_version)
 SELECT id,user_id,request_key,fingerprint,resolution,duration,credits,cost_fen,created,day,
 CASE WHEN state IN ('completed','failed') THEN state ELSE 'unknown' END,provider_id,next_poll,'legacy',1 FROM wan_jobs_v1;
DROP TABLE wan_jobs_v1;
CREATE INDEX wan_day ON wan_jobs(day);
CREATE INDEX wan_pending ON wan_jobs(state,created);
CREATE TABLE wan_health(id INTEGER PRIMARY KEY CHECK(id=1), failures INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0);
INSERT INTO wan_health(id) VALUES(1);
CREATE TRIGGER reserve AFTER INSERT ON wan_jobs BEGIN
 SELECT CASE WHEN NEW.state<>'queued' OR NEW.cost_mode<>'first_frame' OR NEW.day<>date('now','+8 hours')
 OR NOT EXISTS(SELECT 1 FROM wan_quotes WHERE resolution=NEW.resolution AND credits=NEW.credits
 AND input_rate_fen=NEW.input_rate_fen AND output_rate_fen=NEW.output_rate_fen AND price_version=NEW.price_version
 AND overhead_bps=NEW.overhead_bps AND estimated_input_seconds=NEW.estimated_input_seconds
 AND estimated_model_cost_fen=NEW.estimated_model_cost_fen AND estimated_cost_fen=NEW.estimated_cost_fen
 AND estimated_cost_fen=NEW.reserved_cost_fen) THEN RAISE(ABORT,'quote') END;
 SELECT CASE WHEN (SELECT paused FROM wan_health WHERE id=1)=1 THEN RAISE(ABORT,'paused') END;
 SELECT CASE WHEN NEW.reserved_cost_fen>800 OR
 (SELECT sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))) FROM wan_jobs WHERE day=NEW.day)>3000
 THEN RAISE(ABORT,'budget') END;
 SELECT CASE WHEN (SELECT count(*) FROM wan_jobs WHERE state NOT IN ('failed','completed'))>2
 OR (SELECT count(*) FROM wan_jobs WHERE user_id=NEW.user_id AND state NOT IN ('failed','completed'))>1
 THEN RAISE(ABORT,'concurrency') END;
 UPDATE users SET credits=credits-NEW.credits,frozen=frozen+NEW.credits
 WHERE id=NEW.user_id AND disabled=0 AND credits>=NEW.credits AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;
CREATE TRIGGER lock_snapshot BEFORE UPDATE OF id,user_id,request_key,fingerprint,resolution,duration,credits,
 input_rate_fen,output_rate_fen,input_seconds,estimated_input_seconds,output_seconds,estimated_model_cost_fen,
 estimated_cost_fen,reserved_cost_fen,cost_mode,overhead_bps,price_version,day,created ON wan_jobs
 BEGIN SELECT RAISE(ABORT,'locked'); END;
CREATE TRIGGER job_keep BEFORE DELETE ON wan_jobs BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER transition BEFORE UPDATE OF state ON wan_jobs WHEN NOT (
 (OLD.state='queued' AND NEW.state IN ('sending','failed','unknown')) OR
 (OLD.state='sending' AND NEW.state IN ('polling','unknown','failed')) OR
 (OLD.state='polling' AND NEW.state IN ('copying','failed','unknown')) OR
 (OLD.state='copying' AND NEW.state IN ('completed','failed','unknown')) OR
 (OLD.state='unknown' AND (NEW.state='failed' OR
  (NEW.recheck_ref IS NOT NULL AND NEW.provider_id IS NOT NULL AND
    ((NEW.state='polling' AND OLD.result_url IS NULL) OR (NEW.state='copying' AND OLD.result_url IS NOT NULL))))))
 BEGIN SELECT RAISE(ABORT,'locked'); END;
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
CREATE TRIGGER cost_once BEFORE UPDATE OF actual_cost_fen,actual_output_seconds,cost_status,cost_ref,cost_reason ON wan_jobs
 WHEN OLD.cost_status='confirmed' OR NEW.cost_ref IS NULL OR NEW.cost_status<>'confirmed'
 BEGIN SELECT RAISE(ABORT,'cost locked'); END;
CREATE TRIGGER cost_audit AFTER UPDATE OF cost_status ON wan_jobs BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,job_id,amount,reason)
 VALUES(NEW.cost_ref,'confirm_cost_fen',NEW.user_id,NEW.id,NEW.actual_cost_fen,NEW.cost_reason);
END;
CREATE TRIGGER health_failure AFTER UPDATE OF state ON wan_jobs
 WHEN (NEW.state='failed' AND NEW.reason='provider_failed' AND NEW.manual_ref IS NULL)
 OR (NEW.state='unknown' AND OLD.state IN ('sending','polling'))
 BEGIN
 UPDATE wan_health SET failures=failures+1,paused=CASE WHEN failures>=2 THEN 1 ELSE paused END WHERE id=1;
END;
CREATE TRIGGER health_success AFTER UPDATE OF state ON wan_jobs WHEN NEW.state='copying' BEGIN
 UPDATE wan_health SET failures=0 WHERE id=1;
END;

CREATE TRIGGER recheck_audit AFTER UPDATE OF state ON wan_jobs WHEN OLD.state='unknown' AND NEW.state IN ('polling','copying') BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,job_id,reason)
 VALUES(NEW.recheck_ref,'recheck',NEW.user_id,NEW.id,NEW.reason);
END;
CREATE TRIGGER provider_id_lock BEFORE UPDATE OF provider_id ON wan_jobs
 WHEN OLD.provider_id IS NOT NULL OR OLD.state<>'sending'
 BEGIN SELECT RAISE(ABORT,'provider locked'); END;
CREATE TRIGGER block_negative_balance BEFORE UPDATE OF credits ON users WHEN NEW.credits<0 OR typeof(NEW.credits)<>'integer'
 BEGIN SELECT RAISE(ABORT,'balance'); END;
