-- A lost POST can still be in flight when a restored tab checks its key.
-- Serialize closing a missing key against the original hold, in either order.
CREATE TABLE language_closed_keys (
  user_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  PRIMARY KEY(user_id, request_key)
);
CREATE TRIGGER language_closed_before_hold BEFORE INSERT ON eva_calls
WHEN NEW.business='llm' AND EXISTS (
  SELECT 1 FROM language_closed_keys
  WHERE user_id=NEW.user_id AND request_key=NEW.idempotency_key
)
BEGIN
  SELECT RAISE(ABORT,'language_request_closed');
END;
