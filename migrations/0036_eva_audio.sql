-- 0036 EVA Seed Audio 1.5 配音+音效 (2027-01-01, Jordan approved).
-- Reuses eva_calls hold/settle triggers with business='audio'.
ALTER TABLE eva_calls ADD COLUMN upstream_task_id TEXT;
INSERT OR IGNORE INTO eva_business_budget VALUES('audio',10000,1000,0,0);
INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-audio-seed-1.5','audio',NULL,NULL,NULL,1000,0,10000,0,1);
