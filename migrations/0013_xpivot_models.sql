-- XuanShu real models, RMB pricing confirmed by Jordan:
-- seedance2.0-mini-sx-480p ¥0.06/s (¥0.30/5s, reserve ¥0.36),
-- seedance2.0-sx-480p      ¥0.12/s (¥0.60/5s, reserve ¥0.72).
-- Both 480P/5s, sale 75 credits. Budgets unchanged: xpivot ¥5/day,
-- ¥4 single-task cap, concurrency 1 (reserve trigger from 0011).
-- Seeds are upserts: re-running / pre-existing rows (e.g. the ¥0.54/s
-- placeholder from 0011, or an admin-disabled row) get price, provider
-- and enabled state corrected, not silently kept.
ALTER TABLE model_prices ADD COLUMN provider TEXT NOT NULL DEFAULT 'happywan'
 CHECK(provider IN ('happywan','xpivot'));
ALTER TABLE model_prices ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1
 CHECK(enabled IN (0,1));

INSERT INTO model_prices(model,resolution,duration,credits,legacy_reserve_fen,
 input_rate_fen,output_rate_fen,estimated_input_seconds,overhead_bps,price_version,
 provider,enabled)
 VALUES('xpivot-seedance','480P',5,75,72,12,12,5,2000,2,'xpivot',1),
       ('xpivot-seedance-mini','480P',5,75,36,6,6,5,2000,2,'xpivot',1)
 ON CONFLICT(model,resolution,duration) DO UPDATE SET
  credits=excluded.credits,legacy_reserve_fen=excluded.legacy_reserve_fen,
  input_rate_fen=excluded.input_rate_fen,output_rate_fen=excluded.output_rate_fen,
  estimated_input_seconds=excluded.estimated_input_seconds,
  overhead_bps=excluded.overhead_bps,price_version=excluded.price_version,
  provider=excluded.provider,enabled=excluded.enabled;

DROP VIEW wan_quotes;
CREATE VIEW wan_quotes AS
 SELECT *, (estimated_model_cost_fen*(10000+overhead_bps)+9999)/10000 AS estimated_cost_fen FROM
 (SELECT *,
   CASE WHEN model LIKE 'xpivot-seedance%' THEN output_rate_fen*duration
        ELSE input_rate_fen*estimated_input_seconds+output_rate_fen*duration END
   AS estimated_model_cost_fen
  FROM model_prices
  WHERE duration=5 AND enabled=1
    AND ((model='happywan' AND provider='happywan' AND resolution IN ('480P','720P'))
      OR (model IN ('xpivot-seedance','xpivot-seedance-mini') AND provider='xpivot' AND resolution='480P')));
