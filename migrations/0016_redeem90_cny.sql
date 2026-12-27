-- E-7.11: 90-credit redemption denomination (admin whitelist in code)
-- and CNY cost-accounting currency for Seedance 2.5 720P.
-- Supplier displays 5 platform quota; Jordan paid ¥20 for 20 quota,
-- so actual cost is ¥5/request = 500 fen CNY, reserve 600 fen,
-- sale 90 credits. Historical wan_jobs snapshots are NOT rewritten.
UPDATE model_prices SET billing_currency='CNY'
 WHERE model='xpivot-seedance25-720' AND resolution='720P';
