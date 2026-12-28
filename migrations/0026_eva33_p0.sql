-- EVA-33 P0: idempotency fingerprint/result replay, cost-field
-- separation (unconfirmed actual = NULL), delivery_pending records,
-- Seedance 2.6 Flash 官转V single-spec test candidate (default OFF).
ALTER TABLE eva_calls ADD COLUMN request_fingerprint TEXT;
ALTER TABLE eva_calls ADD COLUMN result_json TEXT;
ALTER TABLE eva_calls ADD COLUMN error TEXT;
ALTER TABLE eva_calls ADD COLUMN estimated_cost_micro INTEGER;
ALTER TABLE wan_jobs ADD COLUMN cost_micro_yuan INTEGER;
ALTER TABLE image_tasks ADD COLUMN eva_call_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS image_tasks_eva_call ON image_tasks(eva_call_id) WHERE eva_call_id IS NOT NULL;
INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-seedance-2-6-flash-second-line-v','video','480P','9:16',4,1,0,36,0,0);
-- Estimated/reserved stay; unproven actuals must not masquerade.
UPDATE eva_calls SET actual_cost_fen=NULL WHERE cost_status='unconfirmed';
UPDATE wan_jobs SET actual_cost_fen=NULL WHERE cost_status='unconfirmed' AND provider='eva';
-- Align per-business consumed with source rows (33A found 5fen/2req drift).
UPDATE eva_business_budget SET
 consumed_fen=(SELECT coalesce(sum(reserved_cost_fen),0) FROM wan_jobs WHERE provider='eva'),
 consumed_requests=(SELECT count(*) FROM wan_jobs WHERE provider='eva')
 WHERE business='video';
UPDATE eva_business_budget SET
 consumed_fen=(SELECT coalesce(sum(reserved_cost_fen),0) FROM eva_calls WHERE business='image'),
 consumed_requests=(SELECT count(*) FROM eva_calls WHERE business='image')
 WHERE business='image' AND EXISTS(SELECT 1 FROM eva_calls WHERE business='image');
UPDATE eva_business_budget SET
 consumed_fen=(SELECT coalesce(sum(reserved_cost_fen),0) FROM eva_calls WHERE business='llm'),
 consumed_requests=(SELECT count(*) FROM eva_calls WHERE business='llm')
 WHERE business='llm' AND EXISTS(SELECT 1 FROM eva_calls WHERE business='llm');
