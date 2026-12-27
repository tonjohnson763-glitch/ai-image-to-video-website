-- 0023 fullcheck fixes:
-- 1) finish trigger: allow provider_failed auto-refund from copying too
--    (polling->copying then upstream failed previously aborted 'review
--    required' and froze credits until manual handling).
-- 2) terminalize stale mock demo tasks stuck queued/processing since
--    2026-12-11..17 so they stop polluting history/stats.
DROP TRIGGER IF EXISTS finish;
CREATE TRIGGER finish AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 SELECT CASE WHEN NEW.state='failed' AND NEW.manual_ref IS NULL AND NOT
 ((OLD.state='queued' AND NEW.reason='not_submitted') OR (OLD.state IN ('polling','copying') AND NEW.reason='provider_failed'))
 THEN RAISE(ABORT,'review required') END;
 UPDATE users SET frozen=frozen-OLD.credits,
 credits=credits+CASE WHEN NEW.state='failed' THEN OLD.credits ELSE 0 END WHERE id=OLD.user_id;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing user') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
 VALUES(OLD.user_id,OLD.id,CASE WHEN NEW.state='failed' THEN 'refund' ELSE 'settle' END,OLD.credits,NEW.reason);
 INSERT INTO admin_audit(request_id,action,user_id,job_id,amount,reason)
 SELECT NEW.manual_ref,'refund',NEW.user_id,NEW.id,NEW.credits,NEW.reason WHERE NEW.manual_ref IS NOT NULL;
END;
UPDATE generation_tasks SET status='failed', error='演示任务已过期清理'
 WHERE mode='mock' AND status IN ('queued','processing');
