-- No retroactive change to the original reservation day or financial history.
ALTER TABLE wan_jobs ADD COLUMN terminal_at INTEGER;
ALTER TABLE wan_jobs ADD COLUMN video_expires_at INTEGER;
ALTER TABLE wan_jobs ADD COLUMN input_removed_at INTEGER;
ALTER TABLE wan_jobs ADD COLUMN video_removed_at INTEGER;
ALTER TABLE wan_jobs ADD COLUMN cost_confirmed_at INTEGER;
ALTER TABLE wan_jobs ADD COLUMN review_host TEXT;
ALTER TABLE wan_jobs ADD COLUMN copy_started_at INTEGER;
UPDATE wan_jobs SET result_url=NULL;
UPDATE wan_jobs SET terminal_at=coalesce((SELECT created FROM credit_ledger
 WHERE ref=wan_jobs.id AND kind IN ('settle','refund')),created) WHERE state IN ('completed','failed');
UPDATE wan_jobs SET video_expires_at=terminal_at+604800 WHERE state='completed';
UPDATE wan_jobs SET copy_started_at=created WHERE state='copying';
UPDATE wan_jobs SET cost_confirmed_at=(SELECT created FROM admin_audit WHERE request_id=cost_ref)
 WHERE cost_status='confirmed';
CREATE TRIGGER delivery_clock AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 UPDATE wan_jobs SET terminal_at=unixepoch(),video_expires_at=CASE WHEN NEW.state='completed' THEN unixepoch()+604800 END WHERE id=NEW.id;
END;
CREATE TRIGGER copy_clock AFTER UPDATE OF state ON wan_jobs WHEN NEW.state='copying' BEGIN
 UPDATE wan_jobs SET copy_started_at=unixepoch() WHERE id=NEW.id;
END;
CREATE TRIGGER cost_clock AFTER UPDATE OF cost_status ON wan_jobs WHEN NEW.cost_status='confirmed' BEGIN
 UPDATE wan_jobs SET cost_confirmed_at=unixepoch() WHERE id=NEW.id;
END;
CREATE INDEX input_expiry ON wan_jobs(terminal_at) WHERE input_removed_at IS NULL;
CREATE INDEX video_expiry ON wan_jobs(video_expires_at) WHERE video_removed_at IS NULL;
CREATE VIEW wan_cost_check AS SELECT id,day,reserved_cost_fen,actual_cost_fen,cost_confirmed_at,
 actual_cost_fen-reserved_cost_fen AS delta_fen,
 max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen)) AS budget_fen FROM wan_jobs;

-- A new resume request cannot replay an earlier approval against a new pause.
ALTER TABLE wan_health ADD COLUMN pause_version INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER pause_counter AFTER UPDATE OF paused ON wan_health WHEN OLD.paused=0 AND NEW.paused=1 BEGIN
 UPDATE wan_health SET pause_version=pause_version+1 WHERE id=1;
END;
CREATE TABLE wan_resumes(request_id TEXT PRIMARY KEY,version INTEGER NOT NULL UNIQUE,reason TEXT NOT NULL);
CREATE TRIGGER resume_review AFTER INSERT ON wan_resumes BEGIN
 UPDATE wan_health SET paused=0,failures=0 WHERE id=1 AND paused=1 AND pause_version=NEW.version;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'stale approval') END;
 INSERT INTO admin_audit(request_id,action,user_id,reason) VALUES(NEW.request_id,'resume','model:happywan',NEW.reason);
END;
ALTER TABLE redemption_codes ADD COLUMN issue_reason TEXT;
CREATE TRIGGER issue_audit AFTER INSERT ON redemption_codes WHEN NEW.issue_reason IS NOT NULL BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,amount,reason) VALUES(NEW.id,'issue','code',NEW.credits,NEW.issue_reason);
END;
CREATE TRIGGER retry_copy_audit AFTER UPDATE OF recheck_ref ON wan_jobs
 WHEN OLD.state='copying' AND NEW.state='copying' BEGIN
 INSERT INTO admin_audit(request_id,action,user_id,job_id,reason)
 VALUES(NEW.recheck_ref,'recheck',NEW.user_id,NEW.id,NEW.reason);
END;

CREATE TABLE wan_cleanup_cursor(id INTEGER PRIMARY KEY CHECK(id=1),cursor TEXT);
INSERT INTO wan_cleanup_cursor VALUES(1,NULL);
