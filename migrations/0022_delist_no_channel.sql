-- 0022: delist EVA muse-video-2.0 — upstream has no available channel
-- (2026-12-28 submit: 503 model_not_found 无可用渠道). Catalog entry
-- removed in code; disable the price row so stale clients cannot quote.
UPDATE model_prices SET enabled=0 WHERE model='eva-muse-video-2-0' AND provider='eva';
