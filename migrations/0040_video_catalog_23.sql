-- 0040 video catalog +23 (2027-01-02, Jordan: all group keys ready,
-- open paid): 6 per-second + 6 per-request + 11 per-token (官转)
-- models seeded enabled in eva_test_limits (wildcard spec, same caps
-- as 0027). Token jobs freeze estimate x1.2 in wan_jobs.credits and
-- settle on completion: billed_credits from upstream usage tokens
-- (actual_tokens) or the estimate when usage is unavailable; the
-- finish trigger refunds frozen-billed. Failed jobs refund in full,
-- unchanged. Non-token jobs keep billed_credits NULL = full settle.
ALTER TABLE wan_jobs ADD COLUMN billed_credits REAL
 CHECK(billed_credits IS NULL OR billed_credits>=0);
ALTER TABLE wan_jobs ADD COLUMN actual_tokens INTEGER
 CHECK(actual_tokens IS NULL OR actual_tokens>=0);
ALTER TABLE wan_jobs ADD COLUMN estimated_tokens INTEGER
 CHECK(estimated_tokens IS NULL OR estimated_tokens>=0);
INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-kling-4-5-preview-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-magi-2-5-video','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-2-official','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-2-0','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-fast','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-mini','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-happy-wan-pro','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-magi-2-request','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-magi-2-5-request','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-0-mini-request-line-d','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-5-request-line-b','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-6-request-line-a','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-doubao-seedance-2-0-260128','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-doubao-seedance-2-0-fast-260128','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-doubao-seedance-2-0-mini-260615','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-doubao-seedance-2-5-260628','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-doubao-seedance-2-5-flash-261115','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-doubao-seedance-2-6-261215','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-doubao-seedance-2-6-flash-261215','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-seedance-2-0-token-720p-1080p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-seedance-2-0-fast-token-720p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-seedance-2-0-mini-token-720p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-token-seedance-2-5-token-720p-1080p','video',NULL,NULL,NULL,100,0,2000,0,1);

DROP TRIGGER IF EXISTS finish;
CREATE TRIGGER finish AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 SELECT CASE WHEN NEW.state='failed' AND NEW.manual_ref IS NULL AND NOT
 ((OLD.state='queued' AND NEW.reason='not_submitted') OR (OLD.state IN ('polling','copying') AND NEW.reason='provider_failed'))
 THEN RAISE(ABORT,'review required') END;
 SELECT CASE WHEN NEW.state='completed' AND NEW.billed_credits IS NOT NULL
  AND round(NEW.billed_credits*10)>round(OLD.credits*10)
 THEN RAISE(ABORT,'billed exceeds frozen') END;
 UPDATE users SET frozen=round(frozen-OLD.credits,1),
 credits=round(credits+CASE WHEN NEW.state='failed' THEN OLD.credits
  ELSE round(OLD.credits-COALESCE(NEW.billed_credits,OLD.credits),1) END,1)
 WHERE id=OLD.user_id;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing user') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
 SELECT OLD.user_id,OLD.id,'refund',OLD.credits,NEW.reason WHERE NEW.state='failed';
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
 SELECT OLD.user_id,OLD.id,'settle',COALESCE(NEW.billed_credits,OLD.credits),NEW.reason
  WHERE NEW.state='completed' AND COALESCE(NEW.billed_credits,OLD.credits)>0;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
 SELECT OLD.user_id,OLD.id,'refund',round(OLD.credits-NEW.billed_credits,1),NEW.reason
  WHERE NEW.state='completed' AND NEW.billed_credits IS NOT NULL
   AND round((OLD.credits-NEW.billed_credits)*10)>0;
 INSERT INTO admin_audit(request_id,action,user_id,job_id,amount,reason)
 SELECT NEW.manual_ref,'refund',NEW.user_id,NEW.id,NEW.credits,NEW.reason WHERE NEW.manual_ref IS NOT NULL;
END;
