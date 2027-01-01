-- 0039 price-sync watch (2027-01-01 Jordan: server checks every minute).
CREATE TABLE IF NOT EXISTS price_watch_state(
  model_id TEXT PRIMARY KEY, upstream_name TEXT NOT NULL,
  fingerprint TEXT NOT NULL, last_checked INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS price_watch_alerts(
  id TEXT PRIMARY KEY, model_id TEXT NOT NULL, kind TEXT NOT NULL,
  detail TEXT NOT NULL, created_at INTEGER NOT NULL,
  acked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_price_watch_alerts ON price_watch_alerts(acked, created_at DESC);
