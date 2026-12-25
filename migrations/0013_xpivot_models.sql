-- XuanShu real models, RMB pricing confirmed by Jordan:
-- seedance2.0-mini-sx-480p ¥0.06/s (¥0.30/5s, reserve ¥0.36),
-- seedance2.0-sx-480p      ¥0.12/s (¥0.60/5s, reserve ¥0.72).
-- Both 480P/5s, sale 75 credits. Budgets unchanged: xpivot ¥5/day,
-- ¥4 single-task cap, concurrency 1 (reserve trigger from 0011).
UPDATE model_prices SET legacy_reserve_fen=72,input_rate_fen=12,output_rate_fen=12,
 price_version=2
 WHERE model='xpivot-seedance' AND resolution='480P' AND duration=5;
INSERT INTO model_prices(model,resolution,duration,credits,legacy_reserve_fen,
 input_rate_fen,output_rate_fen,estimated_input_seconds,overhead_bps,price_version)
 VALUES('xpivot-seedance-mini','480P',5,75,36,6,6,5,2000,2)
 ON CONFLICT(model,resolution,duration) DO UPDATE SET
  legacy_reserve_fen=36,input_rate_fen=6,output_rate_fen=6,price_version=2;

DROP VIEW wan_quotes;
CREATE VIEW wan_quotes AS
 SELECT *, (estimated_model_cost_fen*(10000+overhead_bps)+9999)/10000 AS estimated_cost_fen FROM
 (SELECT *,
   CASE WHEN model LIKE 'xpivot-seedance%' THEN output_rate_fen*duration
        ELSE input_rate_fen*estimated_input_seconds+output_rate_fen*duration END
   AS estimated_model_cost_fen
  FROM model_prices
  WHERE duration=5 AND ((model='happywan' AND resolution IN ('480P','720P'))
                     OR (model IN ('xpivot-seedance','xpivot-seedance-mini') AND resolution='480P')));
